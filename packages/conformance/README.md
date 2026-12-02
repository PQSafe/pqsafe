# @pqsafe/conformance

Standalone conformance test harness for the **AP2-PQ profile** — the dual-signature payment mandate standard that pairs ECDSA-P256 with ML-DSA-65 (NIST FIPS 204 Level 3, 3,309-byte signature). Any rail integrator (Stripe, Airwallex, Plaid, or anyone claiming AP2-PQ compatibility) can run this harness to certify their ML-DSA-65 implementation against the six canonical PQSafe test vectors, including the critical negative vector that guards against the `pqcrypto 0.4.0` silent-accept exposure.

---

## Install

```bash
npm install --save-dev @pqsafe/conformance @noble/post-quantum
```

---

## Quick start

**1. Implement the `Verifier` interface** in a `.js` or `.mjs` file:

```js
// my-verifier.js
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'

export default {
  async verify({ publicKey, message, signature }) {
    try {
      const valid = ml_dsa65.verify(signature, message, publicKey)
      return { valid }
    } catch (err) {
      return { valid: false, reason: err.message }
    }
  }
}
```

**2. Run the harness:**

```bash
npx pqsafe-conformance --impl ./my-verifier.js
```

**Expected output using the canonical fixtures (all 6 passing):**

```
TAP version 14
1..6
# AP2-PQ Conformance — vectors from https://pqsafe.xyz/spec/ap2-pq-test-vectors-v1.json
# pubkey fingerprint: f9b83d417d6d92b9
# run at: 2026-05-05T...

ok 1 - tc1-minimal — positive: Minimal 5-field mandate verifies
ok 2 - tc2-array-ordering — positive: Array ordering preserved
ok 3 - tc3-numeric-types — positive: Numeric types handled
ok 4 - tc4-unicode — positive: Unicode fields preserved
ok 5 - tc5-large-payload — positive: Large payload verifies
ok 6 - tc1-neg-tampered-payload — negative: tampered payload rejected

# All 6 tests passed
```

With `--fixtures-url`, an incomplete custom fixture may contain entries that lack either `jcs_base64url` or `mldsa_sig_base64url`; these entries are omitted rather than executed. In the JSON report, `report.total` and `report.results` cover only executed vectors, while `report.skipped` counts the omitted fixture entries.

---

## Options

| Flag | Default | Description |
|------|---------|-------------|
| `--impl <path>` | (required) | Path to your `Verifier` implementation module |
| `--fixtures-url <url>` | `https://pqsafe.xyz/spec/ap2-pq-test-vectors-v1.json` | Override the test-vector URL |
| `--json` | off | Output machine-readable JSON instead of TAP |

---

## Library API

```ts
import { runConformance } from '@pqsafe/conformance'
import type { Verifier } from '@pqsafe/conformance'

const myVerifier: Verifier = { /* ... */ }

const report = await runConformance(myVerifier, {
  fixturesUrl: 'https://pqsafe.xyz/spec/ap2-pq-test-vectors-v1.json', // optional
})

console.log(`${report.passed}/${report.total} passed`)
```

### `Verifier` interface

```ts
interface Verifier {
  verify(input: {
    publicKey: Uint8Array  // 1952 bytes — ML-DSA-65 FIPS 204 Level 3
    message:   Uint8Array  // JCS-canonicalised mandate payload
    signature: Uint8Array  // 3309 bytes
  }): Promise<{ valid: boolean; reason?: string }>
}
```

---

## CI integration

> **Available once `@pqsafe/conformance` is published to npm (2026-05-05/06).**
> Until then the `npm install` step below will fail — that is expected.

### Add the workflow

Copy the inline workflow below to `.github/workflows/ap2-pq-conformance.yml` in your repository, creating the directory if needed. Then edit the single line with `--impl ./path/to/your/verifier.js` to point at your implementation.

### What the workflow does

- Runs on every `push` to `main`, every `pull_request`, and weekly (Monday 00:00 UTC — to catch upstream spec drift)
- Downloads the 6 canonical test vectors from `https://pqsafe.xyz/spec/ap2-pq-test-vectors-v1.json`
- Runs your verifier against all vectors in TAP mode (fails the step on any vector failure)
- Produces a machine-readable `conformance-report.json` artifact (uploaded even on failure)
- Writes a human-readable summary to the GitHub Actions step summary tab

### CI badge

Once your workflow is passing, add the GitHub Actions badge to your README:

```markdown
[![AP2-PQ Conformance](https://github.com/<owner>/<repo>/workflows/AP2-PQ%20Conformance/badge.svg)](https://github.com/<owner>/<repo>/actions/workflows/ap2-pq-conformance.yml)
```

You can also link the static PQSafe conformance badge — a passing badge tells reviewers your implementation matches the canonical AP2-PQ test vectors:

```markdown
[![AP2-PQ Conformant](https://pqsafe.xyz/badges/ap2-pq-conformant.svg)](https://pqsafe.xyz/spec/ap2-pq-v1/)
```

### Inline workflow

```yaml
# .github/workflows/ap2-pq-conformance.yml
# Implements the Verifier interface: export default { async verify({ publicKey, message, signature }) { ... } }
name: AP2-PQ Conformance

on:
  pull_request:
  push:
    branches: [main]
  schedule:
    - cron: '0 0 * * 1'

jobs:
  conformance:
    name: ML-DSA-65 + AP2-PQ Test Vectors
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - name: Install @pqsafe/conformance
        run: npm install --no-save @pqsafe/conformance @noble/post-quantum
      - name: Run conformance suite
        run: npx pqsafe-conformance --impl ./path/to/your/verifier.js
      - name: Generate JSON report
        if: always()
        run: npx pqsafe-conformance --impl ./path/to/your/verifier.js --json > conformance-report.json || true
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: conformance-report
          path: conformance-report.json
      - name: Write step summary
        if: always()
        run: |
          echo "## AP2-PQ Conformance Results" >> $GITHUB_STEP_SUMMARY
          if [ -f conformance-report.json ]; then
            PASSED=$(jq -r '.passed' conformance-report.json)
            TOTAL=$(jq -r '.total' conformance-report.json)
            echo "**Vectors passed: ${PASSED}/${TOTAL}**" >> $GITHUB_STEP_SUMMARY
            jq -r '[.results[] | select(.passed == false)] as $failed | if ($failed | length) == 0 then "✅ All vectors passed." else $failed[] | "- ❌ \(.id) — \(.failureReason)" end' conformance-report.json >> $GITHUB_STEP_SUMMARY
          fi
```

---

## Test vectors

Six vectors are published at `https://pqsafe.xyz/spec/ap2-pq-test-vectors-v1.json`:

| ID | Type | What it tests |
|----|------|---------------|
| `tc1-minimal` | positive | Standard 5-field mandate envelope verifies |
| `tc2-array-ordering` | positive | JCS array ordering is stable |
| `tc3-numeric-types` | positive | Numeric field handling |
| `tc4-unicode` | positive | Unicode field values |
| `tc5-large-payload` | positive | Large mandate payload |
| `tc1-neg-tampered-payload` | **negative** | Tampered payload must be **rejected** — guards against the `pqcrypto 0.4.0` silent-accept exposure |

The negative vector is the most important: any implementation that accepts it has a critical security flaw.

---

## Spec reference

- **Profile**: AP2-PQ (not "AP2 standard" — AP2-PQ is a PQSafe-defined profile)
- **Algorithm**: ML-DSA-65 per [NIST FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) Level 3
- **Signature size**: 3,309 bytes (canonical, fixed for ML-DSA-65)
- **Public key size**: 1,952 bytes
- **Serialisation**: JCS ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)) — JSON Canonicalisation Scheme
- **License**: Apache-2.0

---

## Notes for integrators

- This harness is **implementation-agnostic** — it works with any ML-DSA-65 library
- The harness does **not** perform the ECDSA-P256 half of the AP2-PQ dual-signature; it tests ML-DSA-65 only
- Exit code `0` = all tests passed; `1` = one or more failed; `2` = fatal error
- TAP output is compatible with `tap-spec`, `tap-parser`, `jest --reporters tap`, and GitHub Actions

---

*Published by [PQSafe](https://pqsafe.xyz) · Apache-2.0*
