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
  const isTest = (p) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(p);
  return [...seen].sort((a, b) => isTest(a) - isTest(b));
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
    const files = candidateFiles(failureOutput);
    if (!files.length) return null;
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
