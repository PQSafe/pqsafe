# Outside run of pq-receipt-vectors v0.3.7

On 4 December 2026, PQSafe ran the 11 cases marked for acceptance in Holistis’s published receipt vectors. All 11 returned `accept: true` and the expected reason `OK` using the project’s reference verifier. The other 42 cases were outside this run. This checks reproducibility of the published expected-accept results on another machine. It uses the same verifier implementation as the author.

| Input | Revision or environment |
|---|---|
| Verifier and fixture | [holistis/pq-receipt-vectors at cb7b001](https://github.com/holistis/pq-receipt-vectors/tree/cb7b001ed5a13f53a3e4902b6245742181755def), tag v0.3.7 |
| Runtime | macOS, Node v25.8.1, OpenSSL 3.6.4 |
| Selection | Every entry in `vectors/receipt-policy-v1.json` with `expect.accept === true`, using that entry’s policy and the file’s trusted keys |

## Reproduce

Run in Bash with the stated Node version. After cloning, verification runs locally with Node’s built-in modules.

```bash
set -euo pipefail
work=$(mktemp -d)
git clone --quiet https://github.com/holistis/pq-receipt-vectors.git "$work/vectors"
cd "$work/vectors"
git checkout --quiet --detach cb7b001ed5a13f53a3e4902b6245742181755def
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { verifyReceipt } from './src/verify.mjs'
const data = JSON.parse(fs.readFileSync('vectors/receipt-policy-v1.json', 'utf8'))
const controls = data.vectors.filter(v => v.expect.accept === true)
assert.ok(controls.length > 0)
for (const v of controls) {
  const { accept, reason } = verifyReceipt(v.envelope, data.trusted, v.policy)
  assert.deepEqual({ accept, reason }, v.expect, v.id)
  console.log(v.id, accept, reason)
}
console.log(controls.length, 'published positive cases passed')
JS
```

The last line of output was `11 published positive cases passed`. The verifier’s own publisher maintains the [outside-runs log](https://github.com/holistis/pq-receipt-vectors/blob/cb7b001ed5a13f53a3e4902b6245742181755def/docs/OUTSIDE-RUNS.md).

## A separate entry point for PQSafe implementers

PQSafe’s [TypeScript verifier](https://github.com/PQSafe/pqsafe/blob/ce54e6e0e4f9992a584a7409aab0e363ec6715d0/agent-pay/src/envelope.ts#L147) reads a signed spend authorization. It verifies ML-DSA-65 over the UTF-8 bytes of `envelopeJson`, validates the envelope schema and checks its time window. The [invoice receiver](https://github.com/PQSafe/pqsafe/blob/ce54e6e0e4f9992a584a7409aab0e363ec6715d0/agent-pay/examples/invoice-receiver/receiver.ts#L424) supplies an independently configured issuer key and checks the issuer address.

At that revision we ran the SDK’s valid sign/verify round trip and the receiver’s accepted-event/reopen test under Node 22. Both passed. The receiver records the mock deposit as accepted, with settlement still pending. These two tests use PQSafe’s own format. The separate [53-row comparison](https://github.com/holistis/pq-receipt-vectors/pull/9) covers the pqam receipt format.
