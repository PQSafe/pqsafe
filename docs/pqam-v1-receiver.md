# Two positive controls for the AP2 PQC v1 receiver

Eltociear published two sets of signed examples and asked for an independent run against AlgoVoi’s Python receiver. We checked the original positive control from each set. Both implementations produced identical bytes for each signed input. [Upstream contribution](https://github.com/chopmob-cloud/ap2-pq-conformance/pull/4)

| Control | Required signatures | Signed bytes | AlgoVoi Python | PQAM JavaScript |
|---|---|---:|---|---|
| A.valid | ES256 + Ed25519 | 739 | Accepted | Accepted |
| B.valid | ES256 + ML-DSA-65 | 741 | Rejected with an explicit unsupported-algorithm result | Accepted |

Both controls contain the same 501-byte canonical mandate with SHA-256 `cc8315f7696c65b2a07eb278de0e45c3149319526c8d443c7e38a17de04c28e0`. The full signed input also includes the v1 domain, object type and signer set. Its SHA-256 is `634348a750a1ad800852787c1554f93d7e8e6e8834428bf171d5c2a3fc124aca` for A and `8a48f252167abc7a9883b557ba1e5460099fca40e817c8447fc9e73cc3d0ba64` for B.

## Reproduce the result

Run the three blocks in one Bash shell with Python 3.12, Node 22 and npm. The first block downloads the two pinned implementations and the public test material into a temporary directory.

```bash
set -euo pipefail
cd "$(mktemp -d)"
mkdir inputs joint js

joint_rev=aa84ab04e3a6b82815d7ad5dbdc335917f87ce54
pqam_rev=72f3750a2338a37c2b9faa5b48bf7a0b0868c189
joint_base="https://raw.githubusercontent.com/chopmob-cloud/ap2-pq-conformance/$joint_rev"
pqam_base="https://raw.githubusercontent.com/eltociear/pqam/$pqam_rev"
fetch() { curl -fLsS --proto '=https' --tlsv1.2 "$1" -o "$2"; }

fetch "$joint_base/algovoi-side/verify_v1.py" joint/verify_v1.py
fetch "$joint_base/pqam-side/pqam-cross-v1.json" inputs/pqam-cross-v1.json
fetch "$pqam_base/interop/ap2-pq-conformance/ap2pqc-v1.mjs" js/ap2pqc-v1.mjs
fetch "$pqam_base/package.json" js/package.json
fetch "$pqam_base/package-lock.json" js/package-lock.json

python3.12 -m venv .venv
.venv/bin/python -m pip install --disable-pip-version-check --quiet \
  rfc8785==0.1.4 cryptography==46.0.3 pqcrypto==0.4.0
npm ci --prefix js --omit=dev --ignore-scripts --no-audit --no-fund
```

Run AlgoVoi’s published verifier on both controls. The Python receiver explicitly refuses B because this revision lacks ML-DSA-65 verification.

```bash
PYTHONPATH=joint .venv/bin/python - <<'PY'
import hashlib, json
from pathlib import Path
import verify_v1 as receiver

cases = {c["id"]: c["artefact"] for c in json.loads(Path("inputs/pqam-cross-v1.json").read_bytes())["cases"]}
for name in ("A.valid", "B.valid"):
    artifact = cases[name]
    mandate = receiver.jcs(artifact["mandate_body"])
    signed = receiver.signed_input(artifact)
    result = receiver.verify(artifact)
    print(name, len(mandate), hashlib.sha256(mandate).hexdigest())
    print("signed", len(signed), hashlib.sha256(signed).hexdigest(), result.ok, result.errors)
    expected = [] if name == "A.valid" else ["algorithm ML-DSA-65 listed but not verifiable by this verifier"]
    if result.ok != (name == "A.valid") or result.errors != expected:
        raise SystemExit("Unexpected receiver result")
PY
```

Run Eltociear’s published JavaScript verifier on the same inputs. Compare each signed length and digest with the Python output. JavaScript accepts both.

```bash
node --input-type=module - <<'JS'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { jcs, signedInput, verifyV1 } from './js/ap2pqc-v1.mjs';

const { cases } = JSON.parse(readFileSync('inputs/pqam-cross-v1.json', 'utf8'));
for (const name of ['A.valid', 'B.valid']) {
  const { artefact } = cases.find(c => c.id === name);
  const mandate = Buffer.from(jcs(artefact.mandate_body));
  const signed = signedInput(artefact);
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const result = verifyV1(artefact);
  console.log(name, mandate.length, sha256(mandate));
  console.log('signed', signed.length, sha256(signed), result.ok, result.errors);
  if (!result.ok) process.exitCode = 1;
}
JS
```

The remaining 16 cases in the upstream contribution are outside this check. [AlgoVoi receiver](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/aa84ab04e3a6b82815d7ad5dbdc335917f87ce54/algovoi-side/verify_v1.py) · [PQAM verifier](https://github.com/eltociear/pqam/blob/72f3750a2338a37c2b9faa5b48bf7a0b0868c189/interop/ap2-pq-conformance/ap2pqc-v1.mjs)

## Can an updated pqam verifier still read an earlier receipt?

The [December 3 maintainer report](https://github.com/google-agentic-commerce/AP2/issues/250#issuecomment-7384232573) records two fixes in pqam. A downstream receiver may also want to know whether valid receipts remain readable across that revision. We checked two positive controls with pqam’s native receipt API, `verifyBy`. The AP2 v1 mandate comparison above exercises a different format.

| Receipt created or published on `72f3750` | `72f3750` | `8baf560` | SHA-256 of the serialized signed JSON passed to both verifiers |
|---|---|---|---|
| Upstream enforcer receipt (ML-DSA-87) | Accepted | Accepted | `6fb235b6e7b56d78e45f0721e007abb1f903272902d5b3b02f556cd6cfada995` |
| Same receipt body signed with public test keys (Ed25519 + ML-DSA-65) | Accepted | Accepted | `179e11318c1b7be97bb7032e779f3df0c3261a2774b773b2464ab8bc5f54517d` |

From the root of this PQSafe repository, run the following in Bash with Node 22 and npm. Setup downloads the two revisions and their locked runtime dependencies. The final command runs offline. It reads the published receipt from the older revision, signs the synthetic control once with that revision, and passes the same serialized receipt and public key set to both verifiers.

```bash
set -euo pipefail
work=$(mktemp -d)
git clone --quiet https://github.com/eltociear/pqam.git "$work/pqam"
git -C "$work/pqam" worktree add --quiet --detach "$work/before" 72f3750a2338a37c2b9faa5b48bf7a0b0868c189
git -C "$work/pqam" checkout --quiet --detach 8baf5608d26ced71918b4933d4ba62b56d9391ec
for checkout in "$work/before" "$work/pqam"; do
  (cd "$checkout" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
done
node scripts/check-pqam-receipts.mjs "$work/before" "$work/pqam"
```

The hashes identify the signed JSON for these two controls. The separate 53-case [comparison discussed upstream](https://github.com/google-agentic-commerce/AP2/issues/250#issuecomment-7375258502) was outside this run.
