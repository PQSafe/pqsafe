# PQSafe contributor roadmap

December 2026 through November 2027. Our goal is for more people to use PQSafe in their own projects and contribute improvements. We want an independent payment platform to be able to verify a buyer’s spending approval, explain a rejection, and keep evidence another implementation can check. The milestones below are proposals. We’ll update them as contributors publish results and receivers try integrations.

## Where to start

- **First pull request.** Help the [Node verifier run every contributed test case](https://github.com/PQSafe/ap2-pq-test-vectors/issues/1). The issue explains the current gap and how to demonstrate the fix.
- **Independent implementations.** Run a published fixture with your implementation. Share the fixture revision, software version, command, expected result and observed result. Identify which profile you used. The [shared AP2 fixture](https://github.com/chopmob-cloud/ap2-pq-conformance/pull/1) and [AP2 discussion](https://github.com/google-agentic-commerce/AP2/issues/250) document earlier comparisons.
- **Payment integrations.** Bring a receiver-side use case, the decision the receiver needs to make, and a way to test it with synthetic data. The [Nano settlement proposal](https://github.com/PQSafe/pqsafe/issues/8) is one example.
- **Security reporting.** Use the [private report form](https://github.com/PQSafe/pqsafe/security/advisories/new) for sensitive findings.

## How we measure adoption

An independent run report can be a public issue or a link to a downstream project. Include the revision, command and observed result so someone else can repeat it. We track projects that complete a first run and projects that return for another. For community participation, we track first accepted contributions, returning contributors and time to a useful maintainer response. Maintainer-generated commits count toward maintenance activity.

## Milestones

| Period | Maintainer priorities | Evidence that moves the project forward |
|---|---|---|
| Dec 2026–Feb 2027 | Repair the Python verification checks, review the [fixture correction](https://github.com/PQSafe/ap2-pq-test-vectors/pull/2) and [demo and SDK examples](https://github.com/PQSafe/pqsafe/pull/10), then publish a receiver quickstart. | A fresh install accepts the original signed approval and rejects an altered one. An outside implementer can repeat the check and link the exact revision. |
| Mar–May 2027 | Build a sandbox invoice-deposit example. Bind buyer approval to the invoice, beneficiary, currency, amount and expiry. Record what happens when a request repeats or its beneficiary changes. | A receiver can verify the approval and match the provider’s sandbox reference to the invoice. Failed or pending payments display their actual state. |
| Jun–Aug 2027 | Address problems reported by the first independent integrations. Improve version compatibility, reconciliation and repeat use. | The same receiver can reconcile a second invoice and explain each status without maintainer intervention. |
| Sep–Nov 2027 | Document a second independent integration and the compatibility guarantees both receivers need. Prioritize additional adapters from demonstrated use. | A new team can onboard from public documentation, publish its conformance results and reproduce an earlier release’s decisions. |

External contributors and PQSafe maintainers use the same [pull request workflow](CONTRIBUTING.md). Before starting a large change, check the issue for an existing owner or linked pull request. For a small documentation fix, a focused pull request is welcome.
