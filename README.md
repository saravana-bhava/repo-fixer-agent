# repo-fixer-agent

A small agent that takes a repository with a failing test, runs it inside an isolated [E2B](https://e2b.dev) cloud sandbox, asks a code model for a fix, re-runs the tests and prints the diff.

Nothing from the target repository runs on your machine. Clone, install and tests all happen in the sandbox, which is killed at the end of every run.

## How it works

1. Starts an E2B sandbox (10-minute cap).
2. Clones the repository and installs dependencies with lifecycle scripts turned off (`npm install --ignore-scripts`, `composer install --no-scripts`).
3. Runs the test command. If it passes, stops.
4. Reads the files named in the failing stack trace. When the trace only points at test files, it follows their imports to the code under test.
5. Sends the failure output and those files to the patch proposer:
   - **Workers AI** (`@cf/qwen/qwen2.5-coder-32b-instruct`) when Cloudflare credentials are set
   - a **rules-based fixer** for simple `return` value mismatches otherwise (or with `FIXER=rules`)
6. Writes the patch inside the sandbox, re-runs the tests and prints `git diff`.

The proposer is a plain function (`({ failureOutput, readFile }) => patch | null`), so any other model or tool can be dropped in.

## Usage

```bash
npm install
export E2B_API_KEY=...
export CLOUDFLARE_ACCOUNT_ID=...   # optional, enables the Workers AI fixer
export CLOUDFLARE_API_TOKEN=...
node src/fixer.mjs <git-url> "<test command>"
```

## Real run

`examples/discount` ships with a bug: the discount percent is never divided by 100, so 10% off 50.00 comes out negative.

```text
$ node src/fixer.mjs https://github.com/saravana-bhava/repo-fixer-agent.git "cd examples/discount && node --test"
Fixer: Workers AI
Status: fixed
Reason: @cf/qwen/qwen2.5-coder-32b-instruct rewrote examples/discount/price.mjs from the failing test output

diff --git a/examples/discount/price.mjs b/examples/discount/price.mjs
--- a/examples/discount/price.mjs
+++ b/examples/discount/price.mjs
@@ -1,6 +1,6 @@
 // Applies a percentage discount and returns the price rounded to cents.
 export function applyDiscount(price, percent) {
   if (percent < 0 || percent > 100) throw new RangeError('percent must be 0-100');
-  const discounted = price - price * percent;
+  const discounted = price - price * (percent / 100);
   return Math.round(discounted * 100) / 100;
 }
```

The model was only shown the test output and the files involved. It changed the source, not the test, and the second test run passed.

## Tests

```bash
npm test
```

Unit tests use fake sandboxes and a fake model endpoint, so they need no keys and make no network calls.

## Limits

- One patch attempt per run, one file per patch.
- JavaScript/TypeScript, PHP and Python stack traces are recognised. Other languages need a custom proposer.
- The model can be wrong. The diff is printed for review and nothing is pushed back to the target repository.
