# Contributing to PQSafe AgentPay

Choose the repository that fits your contribution.

- **SDKs, integrations, examples, or docs** belong here. For a proposed payment rail, start with a [public issue](https://github.com/PQSafe/pqsafe/issues) describing the use case and how you would test it in a sandbox. A documentation fix can go straight to a pull request.
- **Test results for PQSafe’s published AP2 fixtures** belong in [ap2-pq-test-vectors](https://github.com/PQSafe/ap2-pq-test-vectors/blob/main/CONTRIBUTING.md). Include the fixture revision, implementation and version, command, and observed result so another contributor can repeat the check. To check the historical joint AlgoVoi + PQSafe v0 fixture in a clean Python environment, use the [receiver-facing reproduction recipe](docs/reproduce-joint-fixture.md).

Anyone can fork the project and open a pull request. Maintainers review changes before merging them.

---

## Table of contents

1. [Development setup](#development-setup)
2. [Commit conventions](#commit-conventions)
3. [Testing](#testing)
4. [Lint and type-check](#lint-and-type-check)
5. [Pull request process](#pull-request-process)
6. [Code of conduct](#code-of-conduct)
7. [Security disclosure](#security-disclosure)

---

## Development setup

**Prerequisites:** Node.js ≥ 20, npm ≥ 10. The offline invoice receiver tests require Node.js ≥ 22.13 for `node:sqlite`.

```bash
git clone https://github.com/YOUR-GITHUB-USERNAME/pqsafe.git
cd pqsafe
npm ci
cd agent-pay
npm test
npm run typecheck
```

Fork the repository first and substitute your GitHub username in the clone URL above.
From the same `agent-pay` directory, run `npm run demo:basic` for the SDK example.
For contract changes, run `forge test` in the repository's `evm/` directory with Foundry installed.

---

## Commit conventions

We follow [Conventional Commits](https://www.conventionalcommits.org/):

| Prefix | When to use |
|---|---|
| `feat:` | New feature or capability |
| `fix:` | Bug fix |
| `docs:` | Documentation only |
| `test:` | Adding or fixing tests |
| `refactor:` | Code change that neither fixes a bug nor adds a feature |
| `chore:` | Tooling, deps, CI |
| `perf:` | Performance improvement |
| `security:` | Security hardening (non-breaking) |

Example: `feat(rails): add Wise sandbox adapter`

Keep the subject line ≤ 72 characters. Add a body if the change is non-trivial.

---

## Testing

- All code must ship with tests. No exceptions.
- Test framework: **vitest** (`npm test`)
- Coverage gate: **≥ 80% line coverage** (`npm run test:coverage`)
- Forge tests for any EVM contract changes (`forge test`)
- Canonical JSON edge cases belong in `tests/canonicalization.test.ts`
- For new rails: add a test under `agent-pay/tests/rails/` using a mocked `fetch`

```bash
# Vitest suite
npm test

# Coverage report
npm run test:coverage

# Watch mode (during development)
npm run test:watch
```

`npm test` does not include the [offline invoice receiver example tests](agent-pay/examples/invoice-receiver/README.md#regression-coverage). Run both suites separately from `agent-pay/` with Node.js ≥ 22.13; they run offline without credentials:

```bash
npm run test:example:invoice-receiver
npx --no-install tsx --test examples/invoice-receiver/reconcile.test.ts
```

---

## Lint and type-check

```bash
npm run typecheck   # tsc --noEmit (strict mode)
```

There is no separate ESLint config yet — `tsc --noEmit` is the style gate.
TypeScript strict mode is non-negotiable.

**Key conventions:**
- RFC 8785 JCS (`canonicalize` lib) for any signed JSON — never `JSON.stringify`
- ML-DSA-65 via `@noble/post-quantum` for all signatures
- No `any` types
- Prefer `unknown` + runtime validation (Zod) over `any` for external data

---

## Pull request process

1. Fork the repo and create a feature branch from `main`:
   `git checkout -b feat/your-feature`
2. Make your changes with tests.
3. From `agent-pay/` with Node.js ≥ 22.13, run `npm test && npm run typecheck && npm run test:example:invoice-receiver && npx --no-install tsx --test examples/invoice-receiver/reconcile.test.ts` — must pass cleanly.
4. Open a PR against `main` with a clear description using the PR template.
5. A maintainer will review within 5 business days.
6. Squash-merge is used — keep your PR focused (one concern per PR).

**Branch naming:**
- `feat/<short-name>`
- `fix/<short-name>`
- `docs/<short-name>`
- `security/<short-name>` (coordinate sensitive changes privately first)

---

## What we are looking for

- Rail integrations (new payment rails as adapters in `agent-pay/src/rails/`)
- Framework plugins (LangChain, CrewAI, Mastra, MCP)
- Test cases that catch real edge cases (property-based tests with fast-check
  are especially welcome)
- Documentation improvements and example apps

## What we are not ready for yet

- Production cryptographic changes (in active development by founders)
- Breaking API changes (pre-1.0 stability not yet promised)
- Changes to `agent-pay/src/canonical.ts` without a corresponding RFC citation

---

## Code of conduct

This project adheres to the
[Contributor Covenant v2.1](https://www.contributor-covenant.org/version/2/1/code_of_conduct/).
Be kind, be constructive.

---

## Security disclosure

**Do not open a public GitHub issue for security vulnerabilities.**

See [SECURITY.md](./SECURITY.md) for private contact details and the disclosure timeline.

---

## Questions?

For public development questions, [open an issue](https://github.com/PQSafe/pqsafe/issues/new).
