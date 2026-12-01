import test from 'node:test';
import assert from 'node:assert/strict';
import { runFixerAgent } from '../src/fixer.mjs';

test('runFixerAgent fixes a failing test with rulesBasedFixer and returns git diff', async () => {
  let fileContent = 'export function add(a, b) {\n  return 0;\n}\n';
  let killed = false;
  let testRuns = 0;

  const fakeSandbox = {
    commands: {
      async run(cmd) {
        if (cmd.startsWith('git clone')) return { exitCode: 0, stdout: '', stderr: '' };
        if (cmd.includes('git diff')) {
          return {
            exitCode: 0,
            stdout: 'diff --git a/src/math.mjs b/src/math.mjs\n-  return 0;\n+  return 4;\n',
            stderr: '',
          };
        }
        testRuns += 1;
        if (testRuns === 1) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n+ 0\n- 4\n    at TestContext.<anonymous> (/tmp/repo/src/math.mjs:2:3)',
          };
        }
        return { exitCode: 0, stdout: '1 test passed\n', stderr: '' };
      },
    },
    files: {
      async read(p) {
        assert.equal(p, '/tmp/repo/src/math.mjs');
        return fileContent;
      },
      async write(p, content) {
        assert.equal(p, '/tmp/repo/src/math.mjs');
        fileContent = content;
      },
    },
    async kill() {
      killed = true;
    },
  };

  const result = await runFixerAgent({
    gitUrl: 'https://github.com/example/broken-math.git',
    apiKey: 'e2b_test_fixture',
    installCmd: null,
    createSandbox: async () => fakeSandbox,
  });

  assert.equal(result.status, 'fixed');
  assert.match(result.diff, /\+  return 4;/);
  assert.equal(killed, true);
});

test('runFixerAgent returns already_passing when tests pass on first run', async () => {
  let killed = false;
  const fakeSandbox = {
    commands: {
      async run() {
        return { exitCode: 0, stdout: 'ok\n', stderr: '' };
      },
    },
    files: {},
    async kill() {
      killed = true;
    },
  };

  const result = await runFixerAgent({
    gitUrl: 'https://github.com/example/green-repo.git',
    apiKey: 'e2b_test_fixture',
    installCmd: null,
    createSandbox: async () => fakeSandbox,
  });

  assert.equal(result.status, 'already_passing');
  assert.equal(killed, true);
});

test('runFixerAgent throws when E2B_API_KEY is missing', async () => {
  await assert.rejects(
    () => runFixerAgent({ gitUrl: 'https://github.com/example/x.git', apiKey: '' }),
    /E2B_API_KEY is missing/
  );
});
