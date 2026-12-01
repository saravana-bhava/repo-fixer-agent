import { Sandbox } from 'e2b';
import { fileURLToPath } from 'node:url';

export const SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Built-in rules-based fixer for simple JS/PHP test failures when no LLM is plugged in.
 * Handles:
 *  - JS strict-equality assertion: "Expected values to be strictly equal:\n+ actual\n- expected"
 * @param {object} ctx
 * @param {string} ctx.failureOutput
 * @param {(path: string) => Promise<string>} ctx.readFile
 * @returns {Promise<{ path: string, content: string, reason: string } | null>}
 */
export async function rulesBasedFixer({ failureOutput, readFile }) {
  // Match Node test runner file:line:col and simple expected vs actual
  const fileMatch = failureOutput.match(/at\s+.*?\(?(\/tmp\/repo\/[^\s:)]+\.(?:mjs|js|php)):\d+:\d+\)?/);
  const eqMatch = failureOutput.match(/\+\s+([^\n]+)\n-\s+([^\n]+)/);
  if (!fileMatch || !eqMatch) return null;

  const fullPath = fileMatch[1];
  const relPath = fullPath.replace(/^\/tmp\/repo\//, '');
  const actual = eqMatch[1].trim();
  const expected = eqMatch[2].trim();

  const source = await readFile(relPath);
  if (!source.includes(`return ${actual}`)) return null;

  return {
    path: relPath,
    content: source.replace(`return ${actual}`, `return ${expected}`),
    reason: `Replaced \`return ${actual}\` with \`return ${expected}\` based on test assertion`,
  };
}

/**
 * Run the test -> diagnose -> patch -> re-test -> diff loop inside an E2B sandbox.
 * @param {object} opts
 * @param {string} opts.gitUrl
 * @param {string} [opts.testCmd]
 * @param {string} [opts.apiKey]
 * @param {(ctx: { failureOutput: string, readFile: (p: string) => Promise<string> }) => Promise<{ path: string, content: string, reason: string } | null>} [opts.proposePatch]
 * @param {(opts: { apiKey: string, timeoutMs: number }) => Promise<any>} [opts.createSandbox]
 */
export async function runFixerAgent({
  gitUrl,
  testCmd = 'npm test',
  apiKey = process.env.E2B_API_KEY,
  proposePatch = rulesBasedFixer,
  createSandbox = (o) => Sandbox.create(o),
}) {
  if (!gitUrl) throw new Error('gitUrl is required');
  if (!apiKey) throw new Error('E2B_API_KEY is missing');

  const sandbox = await createSandbox({ apiKey, timeoutMs: SANDBOX_TIMEOUT_MS });
  try {
    const cloneRes = await sandbox.commands.run(`git clone --depth 1 ${JSON.stringify(gitUrl)} /tmp/repo`);
    if (cloneRes.exitCode !== 0) {
      throw new Error(`git clone failed: ${cloneRes.stderr || cloneRes.stdout}`);
    }

    const firstRun = await sandbox.commands.run(`cd /tmp/repo && ${testCmd}`);
    if (firstRun.exitCode === 0) {
      return { status: 'already_passing', diff: '', stdout: firstRun.stdout || '' };
    }

    const failureOutput = `${firstRun.stdout || ''}\n${firstRun.stderr || ''}`.trim();
    const patch = await proposePatch({
      failureOutput,
      readFile: (relPath) => sandbox.files.read(`/tmp/repo/${relPath}`),
    });

    if (!patch) {
      return { status: 'unfixed', diff: '', failureOutput };
    }

    await sandbox.files.write(`/tmp/repo/${patch.path}`, patch.content);
    const secondRun = await sandbox.commands.run(`cd /tmp/repo && ${testCmd}`);
    const diffRes = await sandbox.commands.run('cd /tmp/repo && git diff');

    return {
      status: secondRun.exitCode === 0 ? 'fixed' : 'patch_failed',
      reason: patch.reason,
      diff: diffRes.stdout || '',
      stdout: secondRun.stdout || '',
      stderr: secondRun.stderr || '',
    };
  } finally {
    await sandbox.kill();
  }
}

async function main() {
  const [gitUrl, ...cmdParts] = process.argv.slice(2);
  if (!gitUrl || gitUrl === '--help') {
    console.error('Usage: node src/fixer.mjs <git-url> [test-cmd]');
    process.exit(1);
  }
  const testCmd = cmdParts.length > 0 ? cmdParts.join(' ') : undefined;
  const result = await runFixerAgent({ gitUrl, testCmd });
  console.log(`Status: ${result.status}`);
  if (result.reason) console.log(`Reason: ${result.reason}`);
  if (result.diff) console.log(`\n${result.diff}`);
  process.exit(result.status === 'fixed' || result.status === 'already_passing' ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
