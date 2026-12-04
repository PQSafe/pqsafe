# Offline invoice receiver sandbox

A small receiver showing how a supplier can accept a synthetic buyer's
ML-DSA-65-signed spend envelope for one approved invoice. It uses the existing
TypeScript SDK's `signEnvelope` and `verifyEnvelope` directly. It does **not**
call `executeAgentPayment`, a production rail, a webhook, a network service, or
an external messaging integration.

**the receiver scope:** `deposit.accepted` means provider acceptance only. It confirms
zero funds movement and zero settlements. Receipts and reconciliation therefore
report `settlement.status` as `pending`, with no confirmed or settled timestamp
and no completed settlement record. Final-settlement ingestion is deliberately
covered by the [offline payout reconciliation example](RECONCILIATION.md).

## Run

Requires Node **22.13 or newer** for `node:sqlite` and installed `agent-pay`
dependencies. From `agent-pay/`:

```bash
npm run example:invoice-receiver
```

The demo creates a temporary SQLite database, exercises close/reopen and an
identical retry, prints the pending receipt and reconciliation, and removes the
temporary directory. No credentials, real keys, or payment accounts are needed.
Node 22 may print an `ExperimentalWarning` for `node:sqlite`.

## Flow

1. A synthetic issuer creates an ML-DSA-65 keypair and signs a normal
   `SpendEnvelope`. The buyer agent, recipient allowlist, amount cap, currency,
   validity window, and nonce are signed by the existing SDK.
2. Receiver setup installs the trusted issuer public key and address out of band,
   plus the known beneficiary and currency. Verification always passes that key
   explicitly to `verifyEnvelope`; `signed.dsaPublicKey` from incoming data is
   never used as the root of trust.
3. Receiver setup persists `signed nonce -> exact approved invoice terms` before
   authorization. Terms are invoice ID, beneficiary, currency, integer minor-unit
   amount, and expiry. The registered expiry must equal signed `validUntil`.
4. `receive` verifies the real signature, schema, and validity window; checks the
   configured issuer address; compares presented terms with the registration;
   checks the signed recipient allowlist, currency, and amount cap; then persists
   one deterministic mock `deposit.accepted` event and its mock payment reference.
5. The returned receipt keeps settlement `pending`. An exact retry reads the
   persisted receipt without calling the provider again, including after the
   database is closed and reopened.

The sandbox uses two-decimal currencies: `maxAmount` is multiplied by 100 and
must have at most two decimal places, so `amountMinor` represents hundredths of
the major currency unit. For example, `49.99` corresponds to `amountMinor: 4999`.
A cap with more than two decimal places is rejected as `INVALID_APPROVAL`.

The demo uses a fixed synthetic seed for reproducibility. This is not key
persistence or key management for production.

## Invoice-binding tradeoff

This example chooses **receiver-side nonce registration** because the existing
`SpendEnvelopeSchema` has no invoice field. It binds the signed nonce to the exact
invoice terms without changing the production envelope schema or canonical wire
format. Registration is therefore part of the receiver's trusted local setup and
must be protected accordingly. A nonce cannot be remapped to different terms.

The alternative is adding an invoice identifier or digest to the signed envelope.
That would make the binding self-contained and avoid receiver setup state, but it
would be a protocol/schema change requiring coordinated SDK and interoperability
updates. It would not replace receiver-side idempotency and payment records.

## Atomicity, retries, and reconciliation

`BEGIN IMMEDIATE` wraps the authorization and accepted-provider-event writes in
**one SQLite transaction**. A provider exception rolls back both writes and the
same request can be retried safely. The deterministic mock has no external side
effects; its event and payment IDs are derived from the invoice ID. A uniqueness
constraint on `mock_provider_events.invoice_id` independently enforces one
accepted deposit per invoice.

The receipt and reconciliation distinguish:

- **Authorization:** the receiver accepted the verified signed mandate and exact
  invoice terms (`authorized`).
- **Provider event:** the deterministic mock emitted `deposit.accepted`, linked
  to the authorization nonce and a mock payment ID (`accepted`).
- **Settlement:** still `pending`. the receiver has no settlement table, settlement
  timestamp, final-settlement ingestion, or claim of confirmed funds.

An exact authorization/request pair returns its original receipt. Reusing the
same signed mandate with different invoice terms is rejected. A different mandate
for an already-accepted invoice fails with `INVOICE_ALREADY_ACCEPTED` and cannot
create another deposit. These are local synchronous guarantees only; no
distributed transaction with a real provider is implied.

## Regression coverage

Run `npm run test:example:invoice-receiver` from `agent-pay/`. The isolated
`node:test` suite covers real ML-DSA-65 signing and verification; pending-only
acceptance with no confirmed/settled timestamp or settlement record; identical
receipts and one provider event after close/reopen/retry; mandate and invoice
uniqueness; pinned issuer key and address; expiry, limits, minor units, and terms;
rollback followed by safe retry; and pending reconciliation.

Also run the separate final-settlement reconciliation suite from `agent-pay/`:

```bash
npx --no-install tsx --test examples/invoice-receiver/reconcile.test.ts
```

Both suites run offline without credentials.

The example is intentionally outside the existing Node 20 Vitest suite. CI runs
its independent TypeScript check and tests on Node 22.

The receiver rejects approvals that require a named payment rail. This example uses only its local mock provider.
