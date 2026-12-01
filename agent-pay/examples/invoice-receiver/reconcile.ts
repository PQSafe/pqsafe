/**
 * Offline replay of published Airwallex payout semantics for one receiver-approved
 * mock invoice. Inputs are synthetic and example-owned, not signed webhooks.
 * Requires Node 22.13+ for node:sqlite. No network or transfer initiation.
 */

import { DatabaseSync } from 'node:sqlite'

const EVENT_STATUS = {
  'payout.transfer.processing': 'processing',
  'payout.transfer.sent': 'sent',
  'payout.transfer.paid': 'paid',
  'payout.transfer.failed': 'failed',
  'payout.transfer.cancelled': 'cancelled',
} as const

export type PayoutEventType = keyof typeof EVENT_STATUS
export type PayoutStatus = (typeof EVENT_STATUS)[PayoutEventType]
export type BeneficiarySettlement =
  | 'pending'
  | 'confirmed'
  | 'not_confirmed'
  | 'manual_review'

interface CommonFields {
  invoiceId: string
  authorizationNonce: string
  paymentId: string
  amountMinor: number
  currency: string
  beneficiary: string
}

/** Every field is synthetic normalized input owned by this example. */
export interface SyntheticPayoutEvent extends CommonFields {
  schemaVersion: 1
  source: 'synthetic-normalized'
  eventId: string
  eventType: PayoutEventType
  occurredAt: string
}

/** This is a separate mock assertion, never inferred from payout.transfer.paid. */
export interface MockBeneficiaryReceipt extends CommonFields {
  schemaVersion: 1
  source: 'explicit-mock-beneficiary-confirmation'
  receiptId: string
  confirmedAt: string
}

export interface ReconciliationView {
  invoiceId: string
  paymentId: string
  providerStatus: PayoutStatus | null
  providerReportedPaid: boolean
  receiptId: string | null
  beneficiarySettlement: BeneficiarySettlement
  confirmedBeneficiarySettlements: 0 | 1
  eventCount: number
  manualReviewReasons: Array<
    'CONTRADICTORY_PROVIDER_HISTORY' | 'RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS'
  >
}

type Invoice = CommonFields

interface EventRow {
  payload_json: string
}

interface ReceiptRow {
  payload_json: string
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${field} must be a non-empty string`)
  }
  return value
}

function isoTime(value: unknown, field: string): string {
  const text = requiredString(value, field)
  const milliseconds = Date.parse(text)
  if (!Number.isFinite(milliseconds)) throw new TypeError(`${field} must be an ISO timestamp`)
  return new Date(milliseconds).toISOString()
}

function commonFields(input: CommonFields): CommonFields {
  if (
    !Number.isSafeInteger(input.amountMinor) ||
    input.amountMinor <= 0
  ) {
    throw new TypeError('amountMinor must be a positive safe integer')
  }
  return {
    invoiceId: requiredString(input.invoiceId, 'invoiceId'),
    authorizationNonce: requiredString(input.authorizationNonce, 'authorizationNonce'),
    paymentId: requiredString(input.paymentId, 'paymentId'),
    amountMinor: input.amountMinor,
    currency: requiredString(input.currency, 'currency'),
    beneficiary: requiredString(input.beneficiary, 'beneficiary'),
  }
}

function normalizeEvent(input: SyntheticPayoutEvent): SyntheticPayoutEvent {
  if (input.schemaVersion !== 1 || input.source !== 'synthetic-normalized') {
    throw new TypeError('event must identify itself as schemaVersion 1 synthetic-normalized input')
  }
  if (!Object.hasOwn(EVENT_STATUS, input.eventType)) {
    throw new TypeError('unsupported synthetic payout eventType')
  }
  return {
    schemaVersion: 1,
    source: 'synthetic-normalized',
    eventId: requiredString(input.eventId, 'eventId'),
    eventType: input.eventType,
    occurredAt: isoTime(input.occurredAt, 'occurredAt'),
    ...commonFields(input),
  }
}

function normalizeReceipt(input: MockBeneficiaryReceipt): MockBeneficiaryReceipt {
  if (
    input.schemaVersion !== 1 ||
    input.source !== 'explicit-mock-beneficiary-confirmation'
  ) {
    throw new TypeError('receipt must identify itself as an explicit mock beneficiary confirmation')
  }
  return {
    schemaVersion: 1,
    source: 'explicit-mock-beneficiary-confirmation',
    receiptId: requiredString(input.receiptId, 'receiptId'),
    confirmedAt: isoTime(input.confirmedAt, 'confirmedAt'),
    ...commonFields(input),
  }
}

function matchesInvoice(invoice: Invoice, input: CommonFields): boolean {
  return (
    input.invoiceId === invoice.invoiceId &&
    input.authorizationNonce === invoice.authorizationNonce &&
    input.paymentId === invoice.paymentId &&
    input.amountMinor === invoice.amountMinor &&
    input.currency === invoice.currency &&
    input.beneficiary === invoice.beneficiary
  )
}

export class InvoiceReconciler {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS reconciliation_invoices (
        invoice_id TEXT PRIMARY KEY,
        authorization_nonce TEXT NOT NULL UNIQUE,
        payment_id TEXT NOT NULL UNIQUE,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency TEXT NOT NULL,
        beneficiary TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reconciliation_events (
        event_id TEXT NOT NULL PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES reconciliation_invoices(invoice_id),
        event_type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reconciliation_receipts (
        receipt_id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL UNIQUE REFERENCES reconciliation_invoices(invoice_id),
        payload_json TEXT NOT NULL
      );
    `)
  }

  close(): void {
    this.db.close()
  }

  /** Replay is atomic. Repeating byte-equivalent normalized input is idempotent. */
  replay(
    invoiceId: string,
    events: readonly SyntheticPayoutEvent[] = [],
    receipts: readonly MockBeneficiaryReceipt[] = [],
  ): ReconciliationView {
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      const invoice = this.ensureInvoice(invoiceId)
      for (const input of events) {
        const event = normalizeEvent(input)
        this.assertMatches(invoice, event)
        const payload = JSON.stringify(event)
        const existing = this.db.prepare(
          'SELECT payload_json FROM reconciliation_events WHERE event_id = ?',
        ).get(event.eventId) as { payload_json: string } | undefined
        if (existing) {
          if (existing.payload_json !== payload) {
            throw new Error('eventId was reused with different content; manual review required')
          }
          continue
        }
        this.db.prepare(`
          INSERT INTO reconciliation_events
            (event_id, invoice_id, event_type, occurred_at, payload_json)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          event.eventId,
          event.invoiceId,
          event.eventType,
          event.occurredAt,
          payload,
        )
      }

      for (const input of receipts) {
        const receipt = normalizeReceipt(input)
        this.assertMatches(invoice, receipt)
        const payload = JSON.stringify(receipt)
        const existing = this.db.prepare(
          'SELECT invoice_id, payload_json FROM reconciliation_receipts WHERE receipt_id = ?',
        ).get(receipt.receiptId) as { invoice_id: string; payload_json: string } | undefined
        if (existing) {
          if (existing.invoice_id !== receipt.invoiceId || existing.payload_json !== payload) {
            throw new Error('receiptId was reused with different content; manual review required')
          }
          continue
        }
        const invoiceReceipt = this.db.prepare(
          'SELECT receipt_id FROM reconciliation_receipts WHERE invoice_id = ?',
        ).get(receipt.invoiceId)
        if (invoiceReceipt) {
          throw new Error('invoice already has a different beneficiary receipt; manual review required')
        }
        this.db.prepare(`
          INSERT INTO reconciliation_receipts (receipt_id, invoice_id, payload_json)
          VALUES (?, ?, ?)
        `).run(receipt.receiptId, receipt.invoiceId, payload)
      }
      const view = this.buildView(invoice)
      this.db.exec('COMMIT;')
      return view
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;')
      } catch {
        // Preserve the original error; close also rolls back an open transaction.
      }
      throw error
    }
  }

  reconcile(invoiceId: string): ReconciliationView | undefined {
    const invoice = this.sourceInvoice(invoiceId)
    return invoice ? this.buildView(invoice) : undefined
  }

  private sourceInvoice(invoiceId: string): Invoice | undefined {
    return this.db.prepare(`
      SELECT
        invoice_id AS invoiceId,
        authorization_nonce AS authorizationNonce,
        payment_id AS paymentId,
        amount_minor AS amountMinor,
        currency,
        beneficiary
      FROM mock_provider_events
      WHERE invoice_id = ?
    `).get(invoiceId) as Invoice | undefined
  }

  private ensureInvoice(invoiceId: string): Invoice {
    const source = this.sourceInvoice(invoiceId)
    if (!source) throw new Error('invoice has no receiver-owned approved mock provider event')
    this.db.prepare(`
      INSERT INTO reconciliation_invoices
        (invoice_id, authorization_nonce, payment_id, amount_minor, currency, beneficiary)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING
    `).run(
      source.invoiceId,
      source.authorizationNonce,
      source.paymentId,
      source.amountMinor,
      source.currency,
      source.beneficiary,
    )
    const stored = this.db.prepare(`
      SELECT
        invoice_id AS invoiceId,
        authorization_nonce AS authorizationNonce,
        payment_id AS paymentId,
        amount_minor AS amountMinor,
        currency,
        beneficiary
      FROM reconciliation_invoices
      WHERE invoice_id = ?
    `).get(invoiceId) as Invoice | undefined
    if (!stored || !matchesInvoice(stored, source)) {
      throw new Error('receiver-owned invoice identity changed; manual review required')
    }
    return stored
  }

  private assertMatches(invoice: Invoice, input: CommonFields): void {
    if (!matchesInvoice(invoice, input)) {
      throw new Error(
        'invoice, approval nonce, payment reference, amount, currency, and beneficiary must all match',
      )
    }
  }

  private buildView(invoice: Invoice): ReconciliationView {
    const rows = this.db.prepare(`
      SELECT payload_json FROM reconciliation_events
      WHERE invoice_id = ?
    `).all(invoice.invoiceId) as unknown as EventRow[]
    const events = rows.map((row) => {
      const event = JSON.parse(row.payload_json) as SyntheticPayoutEvent
      return { event, milliseconds: Date.parse(event.occurredAt) }
    })
    events.sort((left, right) =>
      left.milliseconds - right.milliseconds ||
      left.event.eventId.localeCompare(right.event.eventId))

    const receiptRow = this.db.prepare(
      'SELECT payload_json FROM reconciliation_receipts WHERE invoice_id = ?',
    ).get(invoice.invoiceId) as ReceiptRow | undefined
    const receipt = receiptRow
      ? JSON.parse(receiptRow.payload_json) as MockBeneficiaryReceipt
      : undefined

    const reasons = new Set<ReconciliationView['manualReviewReasons'][number]>()
    const firstStatusAtTime = new Map<number, PayoutStatus>()
    for (const { event, milliseconds } of events) {
      const status = EVENT_STATUS[event.eventType]
      const firstStatus = firstStatusAtTime.get(milliseconds)
      if (firstStatus !== undefined && firstStatus !== status) {
        reasons.add('CONTRADICTORY_PROVIDER_HISTORY')
      }
      firstStatusAtTime.set(milliseconds, firstStatus ?? status)
    }
    const failures = events.filter(({ event }) => event.eventType === 'payout.transfer.failed')
    const cancellations = events.filter(({ event }) => event.eventType === 'payout.transfer.cancelled')
    const paid = events.some(({ event }) => event.eventType === 'payout.transfer.paid')

    let highestRank = -1
    for (const { event } of events) {
      if (event.eventType === 'payout.transfer.failed' ||
          event.eventType === 'payout.transfer.cancelled') continue
      const rank = ['processing', 'sent', 'paid'].indexOf(EVENT_STATUS[event.eventType])
      if (rank < highestRank) reasons.add('CONTRADICTORY_PROVIDER_HISTORY')
      highestRank = Math.max(highestRank, rank)
    }

    let providerStatus: PayoutStatus | null = null
    if (failures.length > 0) {
      // Failure is absorbing, including when an older PAID arrives afterwards.
      providerStatus = 'failed'
      if (cancellations.length > 0) reasons.add('CONTRADICTORY_PROVIDER_HISTORY')
      const firstFailure = failures[0]
      if (events.some((item) =>
        item.event.eventType !== 'payout.transfer.failed' &&
        (item.milliseconds > firstFailure.milliseconds ||
          (item.milliseconds === firstFailure.milliseconds &&
            item.event.eventId > firstFailure.event.eventId))
      )) {
        reasons.add('CONTRADICTORY_PROVIDER_HISTORY')
      }
    } else if (cancellations.length > 0) {
      providerStatus = 'cancelled'
      const firstCancellation = cancellations[0]
      if (paid || events.some((item) =>
        item.event.eventType !== 'payout.transfer.cancelled' &&
        (item.milliseconds > firstCancellation.milliseconds ||
          (item.milliseconds === firstCancellation.milliseconds &&
            item.event.eventId > firstCancellation.event.eventId))
      )) {
        reasons.add('CONTRADICTORY_PROVIDER_HISTORY')
      }
    } else if (highestRank >= 0) {
      providerStatus = (['processing', 'sent', 'paid'] as const)[highestRank]
    }

    let beneficiarySettlement: BeneficiarySettlement
    if ((providerStatus === 'failed' || providerStatus === 'cancelled') && receipt) {
      reasons.add('RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS')
    }
    if (reasons.size > 0) {
      beneficiarySettlement = 'manual_review'
    } else if (providerStatus === 'failed' || providerStatus === 'cancelled') {
      beneficiarySettlement = 'not_confirmed'
    } else if (providerStatus === 'paid' && receipt) {
      beneficiarySettlement = 'confirmed'
    } else {
      beneficiarySettlement = 'pending'
    }

    return {
      invoiceId: invoice.invoiceId,
      paymentId: invoice.paymentId,
      providerStatus,
      providerReportedPaid: paid,
      receiptId: receipt?.receiptId ?? null,
      beneficiarySettlement,
      confirmedBeneficiarySettlements: beneficiarySettlement === 'confirmed' ? 1 : 0,
      eventCount: events.length,
      manualReviewReasons: [...reasons].sort(),
    }
  }
}
