# Reproduce the joint AlgoVoi + PQSafe AP2 v0 fixture

This receiver-facing recipe checks the public joint fixture at exactly
[`250ab1897357a62cd22b4ed259fea72f4889dcdf`](https://github.com/chopmob-cloud/ap2-pq-conformance/tree/250ab1897357a62cd22b4ed259fea72f4889dcdf).
It downloads the two published JSON artefacts at that revision; nothing is copied into this repository.

A successful positive run demonstrates all of the following:

1. RFC 8785 canonicalization of AlgoVoi's `mandate_body` produces the published 501 canonical bytes, matching both `expected_jcs_bytes_b64` and `expected_jcs_bytes_hex`.
2. SHA-256 of those bytes matches the independently published literal `sha256:cc8315f7696c65b2a07eb278de0e45c3149319526c8d443c7e38a17de04c28e0` and `expected_canonical_sha256` in both artefacts.
3. PQSafe's ML-DSA-65 signature verifies with the published public key over those same canonical bytes, with `pqcrypto` 0.4.0 returning `True`.

The negative control then changes exactly one byte of that ML-DSA-65 signature, keeps the same public key and canonical payload, and requires verification to return `False` and exit nonzero. **Only PQSafe's ML-DSA-65 signature is cryptographically tested.** AlgoVoi's ES256, Ed25519, and Falcon-1024 signatures are not verified by this recipe.

## Prerequisites

Use `bash`, Python 3.12 (the version exercised for this recipe), `curl`, and network access. The commands create a temporary directory and an isolated virtual environment. Package versions are pinned to the fixture's canonicalizer (`rfc8785` 0.1.4) and `pqcrypto` 0.4.0. Invoke the environment through its explicit `.venv/bin/python` executable; activation is not required.

### 1. Create the clean environment

```bash
set -euo pipefail
cd "$(mktemp -d)"
python3.12 -m venv .venv
.venv/bin/python -m pip install --disable-pip-version-check --quiet rfc8785==0.1.4 pqcrypto==0.4.0
mkdir inputs
```

### 2. Download only the pinned inputs

```bash
revision=250ab1897357a62cd22b4ed259fea72f4889dcdf
base="https://raw.githubusercontent.com/chopmob-cloud/ap2-pq-conformance/$revision"
curl -fLsS --proto '=https' --tlsv1.2 \
  "$base/algovoi-side/ap2-pqc-v0-algovoi-side.json" -o inputs/algovoi.json
curl -fLsS --proto '=https' --tlsv1.2 \
  "$base/pqsafe-side/ap2-pqc-v0-pqsafe-side.json" -o inputs/pqsafe.json
```

### 3. Verify canonical bytes, digest, and PQSafe's original signature

The script lives outside the `inputs/` directory containing the downloaded data. The digest literal below is an independent expected value, not a value read back from either JSON artefact.

```bash
cat > verify_fixture.py <<'PY'
import base64
import hashlib
import json
import sys
from pathlib import Path

import rfc8785
from pqcrypto.sign import ml_dsa_65

if len(sys.argv) != 3:
    raise SystemExit("usage: verify_fixture.py ALGOVOI_JSON PQSAFE_JSON")

algovoi = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
pqsafe = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
assert algovoi["canonicalizer"] == pqsafe["canonicalizer"] == "rfc8785@0.1.4"

canonical = rfc8785.dumps(algovoi["mandate_body"])
assert canonical == base64.b64decode(algovoi["expected_jcs_bytes_b64"], validate=True)
assert canonical.hex() == algovoi["expected_jcs_bytes_hex"]
assert len(canonical) == algovoi["expected_jcs_bytes_length"] == pqsafe["expected_jcs_bytes_length"] == 501
print("Canonical bytes: OK (501 bytes; base64 and hex match)")

published_digest = "sha256:cc8315f7696c65b2a07eb278de0e45c3149319526c8d443c7e38a17de04c28e0"
digest = "sha256:" + hashlib.sha256(canonical).hexdigest()
assert digest == published_digest, "digest does not match the independently published literal"
assert digest == algovoi["expected_canonical_sha256"], "digest does not match AlgoVoi's field"
assert digest == pqsafe["expected_canonical_sha256"], "digest does not match PQSafe's field"
print(f"Canonical SHA-256: OK ({digest}; literal and both fields match)")

entry = pqsafe["signatures"]["ML-DSA-65"]
assert entry["algorithm"] == "ML-DSA-65"
public_key = base64.b64decode(entry["publicKey_b64"], validate=True)
signature = base64.b64decode(entry["signature_b64"], validate=True)
assert len(public_key) == entry["publicKey_length_bytes"] == 1952
assert len(signature) == entry["signature_length_bytes"] == 3309
if not ml_dsa_65.verify(public_key, canonical, signature):
    print("ML-DSA-65 signature: FAIL (pqcrypto 0.4.0 returned False)", file=sys.stderr)
    raise SystemExit(1)
print("ML-DSA-65 signature: OK (pqcrypto 0.4.0 returned True; public key 1952 bytes; signature 3309 bytes)")
print("OVERALL: PASS")
PY
.venv/bin/python -I verify_fixture.py inputs/algovoi.json inputs/pqsafe.json
```

Expected output:

```text
Canonical bytes: OK (501 bytes; base64 and hex match)
Canonical SHA-256: OK (sha256:cc8315f7696c65b2a07eb278de0e45c3149319526c8d443c7e38a17de04c28e0; literal and both fields match)
ML-DSA-65 signature: OK (pqcrypto 0.4.0 returned True; public key 1952 bytes; signature 3309 bytes)
OVERALL: PASS
```

The verifier exits nonzero on a byte, length, or digest mismatch. In particular, `pqcrypto` 0.4.0 reports this signature check with a Boolean return value: the verifier exits 1 on `False` and cannot print `OVERALL: PASS` for that result. Merely calling `verify(...)` without checking its return value is not a valid verification check.

### 4. Confirm rejection of a one-byte changed signature

Create a second PQSafe artefact by flipping one bit in the first decoded signature byte. This changes no other field: in particular, `publicKey_b64`, `mandate_body`, and the canonical 501-byte signed payload remain the same. Run the original positive check above first, then run this negative control.

```bash
.venv/bin/python -I - inputs/pqsafe.json inputs/pqsafe-changed.json <<'PY'
import base64
import json
import sys
from pathlib import Path

source, destination = map(Path, sys.argv[1:3])
pqsafe = json.loads(source.read_text(encoding="utf-8"))
entry = pqsafe["signatures"]["ML-DSA-65"]
signature = bytearray(base64.b64decode(entry["signature_b64"], validate=True))
signature[0] ^= 0x01
entry["signature_b64"] = base64.b64encode(signature).decode("ascii")
destination.write_text(json.dumps(pqsafe, indent=2) + "\n", encoding="utf-8")
PY

set +e
.venv/bin/python -I verify_fixture.py inputs/algovoi.json inputs/pqsafe-changed.json
negative_status=$?
set -e
if [ "$negative_status" -ne 1 ]; then
    printf 'Negative test: ERROR (expected verifier exit 1, got %s)\n' "$negative_status" >&2
    exit 1
fi
printf 'Negative test: OK (changed signature returned False and verifier exited %s)\n' "$negative_status"
```

The negative run prints the same canonical-byte and digest success lines, followed by:

```text
ML-DSA-65 signature: FAIL (pqcrypto 0.4.0 returned False)
Negative test: OK (changed signature returned False and verifier exited 1)
```

This is a negative control for the single published ML-DSA-65 signature only. It does not test ES256, Ed25519, Falcon-1024, other keys or payloads, or general signature malleability.

## Historical v0 scope

The v0 construction signs `JCS(mandate_body)` directly. AlgoVoi supplies ES256, Ed25519, and Falcon-1024 signatures; PQSafe supplies ML-DSA-65. This recipe verifies only the latter. The SHA-256 value above is an expected digest used for comparison, **not** the message substituted for the 501 canonical bytes during ML-DSA-65 verification. PQSafe's artefact carries the expected length and digest plus the public key and signature; its companion verifier at this revision reconstructs the AlgoVoi canonical bytes from embedded hex. The recipe above instead derives them directly from the downloaded AlgoVoi `mandate_body`.

This v0 fixture has no domain-separated object type or signed required signer set, and either half can be verified independently. It therefore does not demonstrate resistance to removing one signature from a hybrid. Subsequent [v1 signer-set work](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/main/algovoi-side/README.md#v1-signed-input) keeps the canonical mandate substrate but changes the signed input to bind a domain tag, object type, and required signer set, with fail-closed handling for missing or unverifiable signers. This recipe intentionally reproduces only the pinned historical v0 snapshot, not v1 or a normative AP2 profile. For the separate two-positive-case v1 receiver check, see [PQAM v1 receiver interoperability](pqam-v1-receiver.md).

## Sources and credits

- Pinned inputs: [AlgoVoi artefact](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/250ab1897357a62cd22b4ed259fea72f4889dcdf/algovoi-side/ap2-pqc-v0-algovoi-side.json) and [PQSafe artefact](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/250ab1897357a62cd22b4ed259fea72f4889dcdf/pqsafe-side/ap2-pqc-v0-pqsafe-side.json).
- Pinned companion verifiers: [AlgoVoi `verify.py`](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/250ab1897357a62cd22b4ed259fea72f4889dcdf/algovoi-side/verify.py) and [PQSafe `verify.py`](https://github.com/chopmob-cloud/ap2-pq-conformance/blob/250ab1897357a62cd22b4ed259fea72f4889dcdf/pqsafe-side/verify.py).
- Fixture contributors: **AlgoVoi ([@chopmob-cloud](https://github.com/chopmob-cloud))** and **PQSafe ([@rayc0](https://github.com/rayc0))**, working in the [AP2 #250 discussion](https://github.com/google-agentic-commerce/AP2/issues/250).
