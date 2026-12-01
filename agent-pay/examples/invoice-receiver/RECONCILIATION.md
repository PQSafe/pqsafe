# Offline invoice payout reconciliation

Replay synthetic payout observations against one invoice approved by the offline receiver. The example matches each observation to the signed approval and mock payment, then calculates the provider status and the number of confirmed beneficiary settlements. It uses Airwallex’s published payout status definitions. All inputs are local test records. Live sandbox callbacks remain untested.

## Run

From `agent-pay`, with Node 22.13+:

```sh
npx --no-install tsx --test examples/invoice-receiver/reconcile.test.ts
```

That one command starts each case from an empty temporary SQLite file, uses the
accepted receiver to create its approved mock invoice, and exercises clean replay,
retry, close/reopen, disordered delivery, timestamp-tie order independence, late
failure, cancellation, contradictory history, and receiver-owned field mismatches.
No package or existing receiver file changes are needed.

## Primary sources and scope

- [Listen for transfer webhook events](https://www.airwallex.com/docs/developer-tools/webhooks/listen-for-webhook-events/transfers)
- [Transfer statuses](https://www.airwallex.com/docs/global-treasury/process-payouts/create-a-transfer/transfer-statuses)
- [Transfer simulation API](https://www.airwallex.com/docs/api/2024-09-27/simulation/transfers)

The example covers the distinct `processing`, `sent`, `paid`, `failed`, and
`cancelled` statuses through the corresponding `payout.transfer.*` event names. In
particular, provider-reported **PAID can later become FAILED**. The simulation API
link documents provider testing facilities, but this example does not call them.

## Inputs are example-owned

`SyntheticPayoutEvent` is a normalized local record, not an Airwallex webhook
payload. All its fields are synthetic and owned by this example:

- `schemaVersion: 1` and `source: "synthetic-normalized"`;
- a local `eventId`, published-semantics `eventType`, and ISO `occurredAt`;
- `invoiceId`, `authorizationNonce`, `paymentId`, `amountMinor`, `currency`, and
  `beneficiary` copied from the receiver-owned match.

`MockBeneficiaryReceipt` is a separate, explicit local assertion with
`source: "explicit-mock-beneficiary-confirmation"`, a `receiptId`, `confirmedAt`,
and the same matching fields. Neither input has a signature field or claims to be
an authenticated provider callback.

Before accepting either input, the reconciler reads `mock_provider_events` and
requires an exact match for invoice ID, approval nonce, provider payment reference,
integer minor-unit amount, currency, and beneficiary. Unknown or mismatched input
is rejected and the replay transaction rolls back.

## Durable and conservative rules

Three additive tables hold a per-invoice snapshot, deduplicated events, and at most
one beneficiary receipt per invoice:

- `reconciliation_invoices`: unique invoice, approval nonce, and payment reference;
- `reconciliation_events`: unique `event_id` plus the full normalized payload;
- `reconciliation_receipts`: unique `receipt_id` and unique `invoice_id`.

Identical normalized events and receipts are idempotent across retry and reopen.
Reuse of an ID with different content is rejected for manual review. A second
receipt for the same invoice is also rejected. These conflicts do not overwrite the
original evidence.

Provider state and beneficiary settlement are deliberately different facts:

1. Events are ordered by normalized `occurredAt`, then `eventId`, for deterministic
   evaluation; arrival sequence is not used. Distinct provider statuses at exactly
   the same normalized time are ambiguous and flagged
   `CONTRADICTORY_PROVIDER_HISTORY`, producing `manual_review`. The same event set
   therefore produces the same view in either delivery order, including timestamp
   ties.
2. `failed` and `cancelled` are distinct and absorbing. An older PAID delivered
   after a failure does not resurrect it. A later PAID or other regressive status
   after a terminal state is retained as evidence and flagged
   `CONTRADICTORY_PROVIDER_HISTORY`; it never changes the terminal state.
3. PAID followed by a strictly later FAILED is valid published semantics, not by
   itself a contradiction. Processing/sent regressions, PAID combined with
   cancellation, and mixed failure/cancellation history are flagged for manual
   review.
4. **PAID alone contributes zero confirmed beneficiary settlements.** Confirmation
   requires both a matching PAID history and the separate matching mock receipt,
   with no contradictory or terminal history. A receipt may arrive first and stays
   pending until PAID.
5. A failure or cancellation without a receipt is `not_confirmed`. If a receipt is
   also present—including confirmation followed by a late failure—the view becomes
   `manual_review` with `RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS`, and the confirmed
   count returns to zero. The receipt is preserved, not silently erased or treated
   as proof that resolves the contradiction.

`confirmedBeneficiarySettlements` is therefore always `0` or `1` for this one
invoice. It is derived from durable evidence on every read rather than incremented,
which prevents duplicate delivery from double-counting.
