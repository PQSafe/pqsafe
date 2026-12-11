# Reconciliation status lookup

Use this lookup with the [offline reconciliation guide](RECONCILIATION.md). Each row is an independent local replay for one approved mock invoice. Every event is a matching `schemaVersion: 1`, `source: "synthetic-normalized"` input; every receipt is a matching `source: "explicit-mock-beneficiary-confirmation"` input. Later events have strictly later `occurredAt` values unless stated otherwise. Except for the `manual_review` row, `manualReviewReasons` is `[]`.

## `providerStatus`

| Exact status | Synthetic input situation | Expected observation |
| --- | --- | --- |
| `processing` | One `payout.transfer.processing` event; no receipt. | `providerReportedPaid: false`; `beneficiarySettlement: "pending"`; `confirmedBeneficiarySettlements: 0`. |
| `sent` | `payout.transfer.processing`, then `payout.transfer.sent`; no receipt. | `providerReportedPaid: false`; `beneficiarySettlement: "pending"`; `confirmedBeneficiarySettlements: 0`. |
| `paid` | `payout.transfer.processing`, `payout.transfer.sent`, then `payout.transfer.paid`; no receipt. | `providerReportedPaid: true`; `beneficiarySettlement: "pending"`; `confirmedBeneficiarySettlements: 0`. PAID alone does not confirm settlement. |
| `failed` | `payout.transfer.paid`, then a later `payout.transfer.failed`; no receipt. | `providerReportedPaid: true`; `beneficiarySettlement: "not_confirmed"`; `confirmedBeneficiarySettlements: 0`. The later failure is not, by itself, contradictory history. |
| `cancelled` | `payout.transfer.processing`, then `payout.transfer.cancelled`; no receipt. | `providerReportedPaid: false`; `beneficiarySettlement: "not_confirmed"`; `confirmedBeneficiarySettlements: 0`. |

With no provider events, `providerStatus` is `null`; a receipt alone leaves `beneficiarySettlement` as `pending` and the confirmed count at `0`.

## `beneficiarySettlement`

| Exact status | Synthetic input situation | Expected observation |
| --- | --- | --- |
| `pending` | One `payout.transfer.paid` event; no receipt. | `providerStatus: "paid"`; `providerReportedPaid: true`; `confirmedBeneficiarySettlements: 0`. |
| `confirmed` | One `payout.transfer.paid` event and its matching mock beneficiary receipt. | `providerStatus: "paid"`; `providerReportedPaid: true`; `confirmedBeneficiarySettlements: 1`. |
| `not_confirmed` | One `payout.transfer.failed` event; no receipt. | `providerStatus: "failed"`; `providerReportedPaid: false`; `confirmedBeneficiarySettlements: 0`. |
| `manual_review` | A matching mock beneficiary receipt and `payout.transfer.paid`, followed by a later `payout.transfer.failed`. | `providerStatus: "failed"`; `providerReportedPaid: true`; `confirmedBeneficiarySettlements: 0`; `manualReviewReasons: ["RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS"]`. |

The executable offline cases remain in [`reconcile.test.ts`](reconcile.test.ts).
