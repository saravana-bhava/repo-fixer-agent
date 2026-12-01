import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateFiles, extractCode, workersAiFixer } from '../src/workers-ai.mjs';

test('candidateFiles lists source files before tests and skips dependencies', () => {
  const out = 'at x (/tmp/repo/examples/discount/price.test.mjs:6:10)\n' +
    'at y (/tmp/repo/examples/discount/price.mjs:4:3)\nat z (/tmp/repo/node_modules/a/b.js:1:1)';
  assert.deepEqual(candidateFiles(out), ['examples/discount/price.mjs', 'examples/discount/price.test.mjs']);
});

test('extractCode returns the first fenced block', () => {
  assert.equal(extractCode('Here:\n```js\nconst a = 1;\n```\n'), 'const a = 1;\n');
  assert.equal(extractCode('no code'), null);
});

test('workersAiFixer turns a model reply into a patch for the source file', async () => {
  const fixer = workersAiFixer({
    accountId: 'acc', apiToken: 'tok',
    fetchImpl: async (url, init) => {
      assert.match(url, /accounts\/acc\/ai\/run\//);
      assert.match(JSON.parse(init.body).messages[0].content, /price\.mjs/);
      return { json: async () => ({ success: true, result: { response: '```js\nexport const x = 2;\n```' } }) };
    },
  });
  const patch = await fixer({
    failureOutput: 'at y (/tmp/repo/src/price.mjs:4:3)',
    readFile: async () => 'export const x = 1;\n',
  });
  assert.deepEqual(patch.path, 'src/price.mjs');
  assert.equal(patch.content, 'export const x = 2;\n');
});

test('relativeImports follows a test file to the code it tests', async () => {
  const { relativeImports } = await import('../src/workers-ai.mjs');
  assert.deepEqual(
    relativeImports('examples/discount/price.test.mjs', "import { a } from './price.mjs';\nimport b from '../lib/util.js';"),
    ['examples/discount/price.mjs', 'examples/lib/util.js'],
  );
});
