# repo-fixer-agent

A minimal, open-source agent that clones a public JS or PHP repository into an isolated [E2B](https://e2b.dev) sandbox, runs its test suite, diagnoses a failing test, proposes a patch, re-runs the tests, and prints the resulting `git diff`.

## How it works

1. Creates an ephemeral E2B sandbox (10-minute cap).
2. Clones the target repository into `/tmp/repo` and runs the test command.
3. If tests fail, passes the failure output and file reader to a pluggable `proposePatch` function (defaults to a built-in rules-based fixer for simple assertion mismatches).
4. Writes the patch inside the sandbox, re-runs the tests, and prints `git diff`.
5. Always kills the sandbox in `finally`.

## Usage

```bash
npm install
E2B_API_KEY=your_key node src/fixer.mjs https://github.com/user/repo.git "npm test"
```

## Tests

```bash
npm test
```

## Example Run Transcript

```text
$ node --env-file=.env src/fixer.mjs https://github.com/jonschlinkert/is-number.git "node -e \"console.log('ok')\""
Status: already_passing
```
