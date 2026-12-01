// Patch proposer backed by Cloudflare Workers AI (free tier).
// Reads the files named in the failing stack trace, asks a code model for a
// corrected version of the most likely culprit, and returns it as a patch.

const DEFAULT_MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';

// Source files from the stack trace, tests last, dependencies skipped.
export function candidateFiles(failureOutput, root = '/tmp/repo/') {
  const seen = new Set();
  const re = new RegExp(`${root.replace(/[/.]/g, '\\$&')}([^\\s:)'"]+\\.(?:mjs|cjs|js|ts|php|py))`, 'g');
  for (const m of failureOutput.matchAll(re)) {
    if (!m[1].includes('node_modules/') && !m[1].startsWith('vendor/')) seen.add(m[1]);
  }
  return [...seen].sort((a, b) => isTestPath(a) - isTestPath(b));
}

const isTestPath = (p) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(p);

// Relative imports of a test file, resolved against its folder.
export function relativeImports(testPath, source) {
  const dir = testPath.includes('/') ? testPath.slice(0, testPath.lastIndexOf('/') + 1) : '';
  const out = [];
  for (const m of source.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const parts = (dir + m[1]).split('/');
    const stack = [];
    for (const part of parts) {
      if (part === '.' || part === '') continue;
      if (part === '..') stack.pop(); else stack.push(part);
    }
    out.push(stack.join('/'));
  }
  return out.filter((p) => !isTestPath(p));
}

// Pulls the first fenced code block out of a model reply.
export function extractCode(reply) {
  const m = reply.match(/```[a-zA-Z]*\n([\s\S]*?)```/);
  return m ? m[1] : null;
}

export function workersAiFixer({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  model = DEFAULT_MODEL,
  fetchImpl = fetch,
} = {}) {
  if (!accountId || !apiToken) throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required');

  return async function proposePatch({ failureOutput, readFile }) {
    let files = candidateFiles(failureOutput);
    if (!files.length) return null;
    // When the trace only names tests, follow their imports to the code under test.
    if (isTestPath(files[0])) {
      const imported = [];
      for (const testFile of files.filter(isTestPath)) {
        imported.push(...relativeImports(testFile, await readFile(testFile)));
      }
      files = [...new Set([...imported, ...files])];
    }
    const target = files[0];
    const context = [];
    for (const path of files.slice(0, 3)) {
      context.push(`--- ${path}\n${await readFile(path)}`);
    }

    const prompt = [
      'A test suite is failing. Fix the bug in the source file, not in the tests.',
      `Return the complete corrected contents of ${target} in one fenced code block and nothing else.`,
      '',
      'Test output:',
      failureOutput.slice(-4000),
      '',
      'Files:',
      context.join('\n\n'),
    ].join('\n');

    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 4096 }),
    });
    const body = await res.json();
    if (!body.success) throw new Error(`Workers AI error: ${JSON.stringify(body.errors)}`);
    const content = extractCode(body.result.response || '');
    if (!content) return null;
    return { path: target, content, reason: `${model} rewrote ${target} from the failing test output` };
  };
}
