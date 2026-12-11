# Community tests: first run

Use the existing Vitest setup for small, deterministic tests that run offline without credentials or external services.

**Prerequisites:** Node.js ≥ 20, npm ≥ 10.

## 1. Install in the package directory

From a clean checkout, install dependencies in `agent-pay/`, not the repository root:

```bash
cd agent-pay
npm install
```

Run the remaining commands from this directory.

## 2. Run an existing offline test

Run the existing [canonicalization test](../canonicalization.test.ts) without downloading any packages:

```bash
npx --no-install vitest run tests/canonicalization.test.ts
```

A successful run exits with status 0 and reports:

```text
Test Files  1 passed (1)
     Tests  18 passed (18)
```

## 3. Add and run a community test

Add a file named `tests/community/my-community.test.ts` (choose a descriptive name). Import `describe`, `it`, and `expect` from `vitest` as needed. Keep the test positive, deterministic, and offline; leave existing tests unchanged.

Run only the new file with the same test runner:

```bash
npx --no-install vitest run tests/community/my-community.test.ts
```

The default configuration discovers `tests/**/*.test.ts`, so no configuration change is needed. Success is indicated by a zero exit status and a `Test Files` summary showing `1 passed`, with no failed tests.

## 4. Report results

Open a new issue in the [project issue tracker](https://github.com/PQSafe/pqsafe/issues). Include the test path, exact command, Node.js and npm versions, and the Vitest summary. For a failure, include the relevant error output and the expected behavior.
