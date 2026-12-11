# pqsafe-agent-pay

[![PyPI](https://img.shields.io/pypi/v/pqsafe-agent-pay)](https://pypi.org/project/pqsafe-agent-pay/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**Python SDK for PQSafe AgentPay — post-quantum signed payment authorization for AI agents.**

Part of the [PQSafe AgentPay](https://github.com/PQSafe/pqsafe) ecosystem. Uses ML-DSA-65 (NIST FIPS 204) for signing. Integrates with LangChain, CrewAI, AutoGen, and any custom Python agent.

---

## What it does

`pqsafe-agent-pay` lets a human wallet owner issue a cryptographically-bound **SpendEnvelope** to an AI agent. The envelope defines exactly what the agent can spend, to whom, and for how long — enforced by an ML-DSA-65 (NIST FIPS 204) post-quantum signature that the agent cannot exceed or forge.

Envelope creation and signing are local. The agent calls `pay(signed_envelope, recipient="...", amount=..., memo="...")` and the SDK locally verifies the signature and validates the policy constraints (amount ceiling, recipient allowlist, and, for non-mock calls, the time window). Non-mock calls then submit the signed envelope and payment request to the hosted PQSafe API with `POST /v1/pay` for dispatch over the configured rail. Use `dry_run=True` or `mock_mode=True` for the offline path, which skips the HTTP call. No long-lived credentials in your agent code. The envelope **is** the authorization.

---

## Install

```bash
pip install pqsafe-agent-pay
```

The normal pip installation requires `pqcrypto>=1.0.0`; it does not fall back to an installation without `pqcrypto`.

For local development:

```bash
git clone https://github.com/PQSafe/pqsafe
cd pqsafe/python-sdk
pip install -e ".[dev]"
```

---

## Quickstart

```python
from pqsafe import create_envelope, generate_keypair, pay, sign_envelope

# 1. Generate an ML-DSA-65 key pair (wallet owner, done once)
keypair = generate_keypair()

# 2. Create a SpendEnvelope — authorizes an AI agent to pay up to $10 USD
envelope = create_envelope(
    issuer="pq1" + "a" * 40,                    # wallet owner's PQSafe address
    agent="supplier-bot-v1",
    max_amount=10.00,
    currency="USD",
    allowed_recipients=["supplier-uuid-here"],
    ttl_seconds=3600,
)

# 3. Sign the envelope (post-quantum ML-DSA-65)
signed = sign_envelope(envelope, keypair)

# 4. Agent pays — signature, allowlist, and amount checks run in dry/mock mode
result = pay(
    signed,
    recipient="supplier-uuid-here",
    amount=5.00,
    memo="Invoice #42",
    dry_run=True,   # remove for live payments; set PQSAFE_API_KEY env var
)

print(result.tx_id)    # "awx_sbx_..." (dry_run) or live txId
print(result.status)   # "mock_confirmed" (dry_run) or API status
```

In dry/mock mode (`dry_run=True` or `mock_mode=True`), signature, recipient-allowlist, and amount-ceiling checks still run, but `validFrom`/`validUntil` checks are skipped. Full temporal enforcement applies only to non-mock calls. The SDK does not perform replay checks, so two successive `pay(..., dry_run=True)` calls using the same signed envelope are not rejected as replays.

Set `PQSAFE_API_KEY` in your environment and remove `dry_run=True` for live calls.

---

## What you get

- **FIPS 204 ML-DSA-65 signing** — 128-bit post-quantum security; powered by `pqcrypto>=1.0.0`
- **Policy enforcement** — amount ceiling, recipient allowlist, and validity window enforced before any payment is dispatched
- **Nonce generation and caller-side replay rejection** — 128-bit random nonce per envelope; the SDK does not record consumed nonces. Callers or consuming services must persist consumed nonces and reject repeats to enforce single use
- **Multi-rail routing** — Airwallex (live sandbox), Wise, Stripe, USDC on Base, x402 via the PQSafe API
- **Framework plugins** — `langchain-pqsafe` and `crewai-pqsafe` provide one-line tool registration and call the PQSafe REST API directly over HTTP
- **AP2 adapter** — interop with [Google AP2 mandates](https://github.com/google-agentic-commerce/AP2) (`pqsafe.adapters`)
- **ACP adapter** — interop with [Stripe ACP Shared Payment Tokens](https://stripe.com/docs/agent-commerce) (`pqsafe.adapters`)
- **Spend policy modes** — `SingleUsePolicy`, `PerTxCapPolicy`, `CumulativeCapPolicy` via `pqsafe.sprint2`
- **Classical fallback** — for source or no-default-dependency environments only: if `pqcrypto` is unavailable and `cryptography` is installed separately, Ed25519 is used (clearly marked; not post-quantum secure; not for production)

---

## API reference

### `generate_keypair() -> KeyPair`

Generate an ML-DSA-65 key pair. Returns a `KeyPair` with `.public_key` and `.secret_key` as raw bytes. Use `.public_key_hex()` and `.secret_key_hex()` for hex-encoded strings.

### `create_envelope(...) -> SpendEnvelope`

| Parameter | Type | Description |
|---|---|---|
| `issuer` | `str` | PQSafe address (`pq1` + 40 hex chars) |
| `agent` | `str` | Agent identifier (1–128 chars) |
| `max_amount` | `float` | Maximum spend allowed |
| `currency` | `str` | ISO 4217 currency code or crypto token symbol (e.g. `"USD"`, `"HKD"`, `"USDC"`); 3–5 characters, normalized to uppercase |
| `allowed_recipients` | `list[str]` | Allowlist of recipient addresses |
| `starts_in_seconds` | `int` | Delay before activation (default 0) |
| `ttl_seconds` | `int` | Validity window in seconds (default 3600) |
| `rail` | `str \| None` | Optional rail constraint |

### `sign_envelope(envelope, keypair) -> SignedEnvelope`

Sign a `SpendEnvelope` with the issuer's ML-DSA-65 key pair.

`sign_envelope` uses its own `json.dumps(raw, sort_keys=True, separators=(",", ":"))` serializer, not the exported `canonical_json_bytes` helper. For cross-SDK compatibility, compare the actual `envelopeJson` UTF-8 bytes rather than assuming universal byte-for-byte parity. The [SDK canonicalization parity guide](../docs/sdk-canonical-parity.md) includes reproducible whole-valued-float, UTF-16-key-ordering, and negative-zero-like-string examples.

### `verify_envelope(signed, public_key_bytes=None, *, skip_temporal=False) -> SpendEnvelope`

Verify a `SignedEnvelope`. Raises `ValueError` on invalid signature or an envelope that is expired or not yet active.

If `public_key_bytes` is omitted, verification uses the `dsa_public_key` embedded in the `SignedEnvelope` (trust-on-first-use semantics). Receivers should pass an independently obtained issuer public key before relying on a payment. The example below passes `keypair.public_key` explicitly to pin verification to the expected issuer key.

`skip_temporal` is keyword-only and defaults to `False`. Set `skip_temporal=True` to skip only the `validFrom`/`validUntil` checks; signature and schema validation still run.

This offline example uses a correctly signed envelope that is not yet active:

```python
from pqsafe import create_envelope, generate_keypair, sign_envelope, verify_envelope

keypair = generate_keypair()
envelope = create_envelope(
    issuer="pq1" + "a" * 40,
    agent="supplier-bot-v1",
    max_amount=10.00,
    currency="USD",
    allowed_recipients=["supplier-uuid-here"],
    starts_in_seconds=60,
    ttl_seconds=3600,
)
signed = sign_envelope(envelope, keypair)

try:
    verify_envelope(signed, keypair.public_key)
except ValueError as exc:
    assert "not yet active" in str(exc)
    print(exc)  # PQSafe: envelope not yet active (valid_from=...)

parsed = verify_envelope(signed, keypair.public_key, skip_temporal=True)
print(parsed.agent)  # supplier-bot-v1
```

### `pay(signed_envelope, ...) -> PaymentResult`

Verify the envelope and, for non-mock calls, POST to `/v1/pay`. Accepts a `PaymentRequest`, plain dict, or keyword args (`recipient`, `amount`, `memo`, `api_key`, `base_url`, `dry_run`, `mock_mode`).

`pay()` provides no separate trusted-key argument. Its local verification uses the key embedded in the signed envelope, so receivers should call `verify_envelope` with an independently obtained issuer key before relying on a payment.

Dry/mock mode skips the HTTP call and `validFrom`/`validUntil` verification; signature, recipient-allowlist, and amount-ceiling checks still run. Non-mock calls enforce the full validity window.

---

## Framework plugins

For LangChain or CrewAI agents, install the framework-specific plugin instead — it provides a drop-in tool that calls the PQSafe REST API directly over HTTP:

```bash
pip install langchain-pqsafe   # LangChain tool: PQSafePaymentTool
pip install crewai-pqsafe      # CrewAI tool: PQSafePaymentTool
```

Both plugins send the same signed-envelope wire format to the PQSafe API for server-side signature verification and payment dispatch; they do not depend on or locally invoke this SDK.

---

## Part of PQSafe AgentPay

- **[`@pqsafe/agent-pay`](https://www.npmjs.com/package/@pqsafe/agent-pay)** — core TypeScript SDK
- **[`@pqsafe/mastra`](https://www.npmjs.com/package/@pqsafe/mastra)** — Mastra workflow integration
- **[`langchain-pqsafe`](https://pypi.org/project/langchain-pqsafe/)** — LangChain tool
- **[`crewai-pqsafe`](https://pypi.org/project/crewai-pqsafe/)** — CrewAI tool

---

## Links

- **Main repo:** [github.com/PQSafe/pqsafe](https://github.com/PQSafe/pqsafe)
- **Docs:** [docs.pqsafe.xyz](https://docs.pqsafe.xyz)
- **Live demo:** [demo.pqsafe.xyz](https://demo.pqsafe.xyz)
- **Website:** [pqsafe.xyz](https://pqsafe.xyz)

---

## License

MIT
