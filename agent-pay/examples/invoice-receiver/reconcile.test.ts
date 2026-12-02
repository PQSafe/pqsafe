import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { signEnvelope } from '../../src/envelope.js'
import type { SpendEnvelope } from '../../src/envelope.js'
import { InvoiceReceiver } from './receiver.js'
import type { InvoiceTerms } from './receiver.js'
import { InvoiceReconciler } from './reconcile.js'
import type {
  MockBeneficiaryReceipt,
  SyntheticPayoutEvent,
} from './reconcile.js'

const NOW = Math.floor(Date.now() / 1000)
const BENEFICIARY = 'synthetic-supplier/deposit-account'
const NONCE = '00000000000000000000000000000005'
const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(0x05))
const issuer = `pq1${bytesToHex(keccak_256(publicKey).slice(0, 20))}`

function approvedInvoice(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'pqsafe-invoice-reconciliation-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const dbPath = join(directory, 'receiver.sqlite')
  const envelope: SpendEnvelope = {
    version: 1,
    issuer,
    agent: 'synthetic-buyer',
    maxAmount: 50,
    currency: 'USD',
    allowedRecipients: [BENEFICIARY],
    validFrom: NOW - 1,
    validUntil: NOW + 3600,
    nonce: NONCE,
  }
  const invoice: InvoiceTerms = {
    invoiceId: 'INV-RECONCILE-001',
    beneficiary: BENEFICIARY,
    currency: 'USD',
    amountMinor: 4_900,
    expiresAt: envelope.validUntil,
  }
  const receiver = new InvoiceReceiver(dbPath, {
    trustedIssuerPublicKey: publicKey,
    trustedIssuerAddress: issuer,
    beneficiary: BENEFICIARY,
    currency: 'USD',
  }, { now: () => NOW })
  try {
    receiver.registerInvoice(NONCE, invoice)
    receiver.receive(signEnvelope(envelope, secretKey, publicKey), invoice)
  } finally {
    receiver.close()
  }

  // Read the actual deterministic reference rather than constructing a parallel integration.
  const db = new DatabaseSync(dbPath)
  let paymentId: string
  try {
    const row = db.prepare(
      'SELECT payment_id AS paymentId FROM mock_provider_events WHERE invoice_id = ?',
    ).get(invoice.invoiceId) as { paymentId: string }
    paymentId = row.paymentId
  } finally {
    db.close()
  }
  const common = {
    invoiceId: invoice.invoiceId,
    authorizationNonce: NONCE,
    paymentId,
    amountMinor: invoice.amountMinor,
    currency: invoice.currency,
    beneficiary: invoice.beneficiary,
  }

  function event(
    eventId: string,
    eventType: SyntheticPayoutEvent['eventType'],
    occurredAt: string,
    overrides: Partial<SyntheticPayoutEvent> = {},
  ): SyntheticPayoutEvent {
    return {
      schemaVersion: 1,
      source: 'synthetic-normalized',
      eventId,
      eventType,
      occurredAt,
      ...common,
      ...overrides,
    }
  }

  function receipt(
    receiptId = 'mock-beneficiary-receipt-001',
    overrides: Partial<MockBeneficiaryReceipt> = {},
  ): MockBeneficiaryReceipt {
    return {
      schemaVersion: 1,
      source: 'explicit-mock-beneficiary-confirmation',
      receiptId,
      confirmedAt: '2026-01-01T00:04:00.000Z',
      ...common,
      ...overrides,
    }
  }

  return { dbPath, invoiceId: invoice.invoiceId, event, receipt }
}

function durableCounts(dbPath: string) {
  const db = new DatabaseSync(dbPath)
  try {
    const count = (table: string) => (db.prepare(
      `SELECT COUNT(*) AS count FROM ${table}`,
    ).get() as { count: number }).count
    return {
      invoices: count('reconciliation_invoices'),
      events: count('reconciliation_events'),
      receipts: count('reconciliation_receipts'),
    }
  } finally {
    db.close()
  }
}

test('clean replay keeps statuses distinct; PAID is zero until an explicit receipt', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-processing', 'payout.transfer.processing', '2026-01-01T00:01:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'processing')
    assert.equal(view.confirmedBeneficiarySettlements, 0)

    view = reconciler.replay(invoiceId, [
      event('evt-sent', 'payout.transfer.sent', '2026-01-01T00:02:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'sent')
    assert.equal(view.confirmedBeneficiarySettlements, 0)

    view = reconciler.replay(invoiceId, [
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.providerReportedPaid, true)
    assert.equal(view.beneficiarySettlement, 'pending')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00Z'),
    ], [receipt()])
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    assert.equal(view.eventCount, 3, 'equivalent retry after reopen is deduplicated')

    view = reconciler.replay(invoiceId, [
      event('evt-processing', 'payout.transfer.processing', '2026-01-01T00:01:00.000Z'),
      event('evt-sent', 'payout.transfer.sent', '2026-01-01T00:02:00.000Z'),
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ], [receipt()])
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    assert.deepEqual(view.manualReviewReasons, [])
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 3, receipts: 1 })
})

test('disordered delivery and late failure cannot resurrect or double-count a payment', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
      event('evt-processing', 'payout.transfer.processing', '2026-01-01T00:01:00.000Z'),
      event('evt-sent', 'payout.transfer.sent', '2026-01-01T00:02:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.confirmedBeneficiarySettlements, 0)

    view = reconciler.replay(invoiceId, [
      event('evt-failed', 'payout.transfer.failed', '2026-01-01T00:04:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'failed', 'published semantics permit PAID to fail later')
    assert.equal(view.beneficiarySettlement, 'not_confirmed')
    assert.deepEqual(view.manualReviewReasons, [])

    view = reconciler.replay(invoiceId, [
      event('evt-older-paid-copy', 'payout.transfer.paid', '2026-01-01T00:02:30.000Z'),
    ])
    assert.equal(view.providerStatus, 'failed')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-paid-after-failure', 'payout.transfer.paid', '2026-01-01T00:05:00.000Z'),
    ], [receipt()])
    assert.equal(view.providerStatus, 'failed')
    assert.equal(view.beneficiarySettlement, 'manual_review')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.deepEqual(view.manualReviewReasons, [
      'CONTRADICTORY_PROVIDER_HISTORY',
      'RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS',
    ])
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 6, receipts: 1 })
})

test('same-time PAID and FAILED are order-independent and require manual review', (t) => {
  const paidFirstFixture = approvedInvoice(t)
  const failedFirstFixture = approvedInvoice(t)
  const paidFirstReconciler = new InvoiceReconciler(paidFirstFixture.dbPath)
  const failedFirstReconciler = new InvoiceReconciler(failedFirstFixture.dbPath)
  try {
    const occurredAt = '2026-01-01T00:03:00.000Z'
    const paidThenFailed = paidFirstReconciler.replay(paidFirstFixture.invoiceId, [
      paidFirstFixture.event('evt-paid', 'payout.transfer.paid', occurredAt),
      paidFirstFixture.event('evt-failed', 'payout.transfer.failed', occurredAt),
    ])
    const failedThenPaid = failedFirstReconciler.replay(failedFirstFixture.invoiceId, [
      failedFirstFixture.event('evt-failed', 'payout.transfer.failed', occurredAt),
      failedFirstFixture.event('evt-paid', 'payout.transfer.paid', occurredAt),
    ])

    assert.deepEqual(failedThenPaid, paidThenFailed)
    assert.equal(paidThenFailed.providerStatus, 'failed')
    assert.equal(paidThenFailed.providerReportedPaid, true)
    assert.equal(paidThenFailed.beneficiarySettlement, 'manual_review')
    assert.deepEqual(paidThenFailed.manualReviewReasons, ['CONTRADICTORY_PROVIDER_HISTORY'])
    assert.equal(paidThenFailed.confirmedBeneficiarySettlements, 0)
    assert.equal(failedThenPaid.confirmedBeneficiarySettlements, 0)
  } finally {
    paidFirstReconciler.close()
    failedFirstReconciler.close()
  }
})

test('a receipt may arrive first, but a later failure moves confirmation to manual review', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  const reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [], [receipt()])
    assert.equal(view.providerStatus, null)
    assert.equal(view.beneficiarySettlement, 'pending')
    assert.equal(view.confirmedBeneficiarySettlements, 0)

    view = reconciler.replay(invoiceId, [
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ])
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.equal(view.confirmedBeneficiarySettlements, 1)

    view = reconciler.replay(invoiceId, [
      event('evt-failed', 'payout.transfer.failed', '2026-01-01T00:05:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'failed')
    assert.equal(view.beneficiarySettlement, 'manual_review')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.deepEqual(view.manualReviewReasons, ['RECEIPT_CONFLICTS_WITH_TERMINAL_STATUS'])
  } finally {
    reconciler.close()
  }
})

test('cancelled stays distinct and absorbing across reopen and stale delivery', (t) => {
  const { dbPath, invoiceId, event } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-processing', 'payout.transfer.processing', '2026-01-01T00:01:00.000Z'),
      event('evt-cancelled', 'payout.transfer.cancelled', '2026-01-01T00:02:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'cancelled')
    assert.equal(view.beneficiarySettlement, 'not_confirmed')
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-stale-sent', 'payout.transfer.sent', '2026-01-01T00:01:30.000Z'),
    ])
    assert.equal(view.providerStatus, 'cancelled')
    assert.deepEqual(view.manualReviewReasons, [])

    view = reconciler.replay(invoiceId, [
      event('evt-paid-after-cancel', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'cancelled')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.deepEqual(view.manualReviewReasons, ['CONTRADICTORY_PROVIDER_HISTORY'])
  } finally {
    reconciler.close()
  }
})

test('receiver-owned field mismatches and conflicting durable IDs are rejected atomically', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  const reconciler = new InvoiceReconciler(dbPath)
  try {
    const mismatches: Array<Partial<SyntheticPayoutEvent>> = [
      { invoiceId: 'INV-OTHER' },
      { authorizationNonce: 'f'.repeat(32) },
      { paymentId: 'mock_pay_other' },
      { amountMinor: 4_901 },
      { currency: 'EUR' },
      { beneficiary: 'synthetic-other/recipient' },
    ]
    for (const override of mismatches) {
      assert.throws(() => reconciler.replay(invoiceId, [
        event('evt-mismatch', 'payout.transfer.processing', '2026-01-01T00:01:00.000Z', override),
      ]), /must all match/)
    }
    assert.deepEqual(durableCounts(dbPath), { invoices: 0, events: 0, receipts: 0 })

    const processing = event(
      'evt-processing',
      'payout.transfer.processing',
      '2026-01-01T00:01:00.000Z',
    )
    reconciler.replay(invoiceId, [processing])
    assert.throws(() => reconciler.replay(invoiceId, [{
      ...processing,
      occurredAt: '2026-01-01T00:01:01.000Z',
    }]), /manual review required/)
    assert.equal(reconciler.reconcile(invoiceId)?.eventCount, 1)

    reconciler.replay(invoiceId, [
      event('evt-paid', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ], [receipt()])
    assert.throws(() => reconciler.replay(invoiceId, [], [
      receipt('mock-beneficiary-receipt-002'),
    ]), /manual review required|UNIQUE constraint failed/)
    assert.equal(reconciler.reconcile(invoiceId)?.confirmedBeneficiarySettlements, 1)
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 2, receipts: 1 })
})

test('two approved invoices keep independent receipt counts across close and reopen', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pqsafe-invoice-reconciliation-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const dbPath = join(directory, 'receiver.sqlite')
  const receiver = new InvoiceReceiver(dbPath, {
    trustedIssuerPublicKey: publicKey,
    trustedIssuerAddress: issuer,
    beneficiary: BENEFICIARY,
    currency: 'USD',
  }, { now: () => NOW })
  const approved = [
    { invoiceId: 'INV-RECONCILE-002', nonce: '00000000000000000000000000000006' },
    { invoiceId: 'INV-RECONCILE-003', nonce: '00000000000000000000000000000007' },
  ].map(({ invoiceId, nonce }) => {
    const envelope: SpendEnvelope = {
      version: 1,
      issuer,
      agent: 'synthetic-buyer',
      maxAmount: 50,
      currency: 'USD',
      allowedRecipients: [BENEFICIARY],
      validFrom: NOW - 1,
      validUntil: NOW + 3600,
      nonce,
    }
    const invoice: InvoiceTerms = {
      invoiceId,
      beneficiary: BENEFICIARY,
      currency: 'USD',
      amountMinor: 4_900,
      expiresAt: envelope.validUntil,
    }
    receiver.registerInvoice(nonce, invoice)
    receiver.receive(signEnvelope(envelope, secretKey, publicKey), invoice)
    return { invoice, nonce }
  })
  receiver.close()

  const db = new DatabaseSync(dbPath)
  let fixtures: Array<{
    invoice: InvoiceTerms
    nonce: string
    paymentId: string
  }>
  try {
    fixtures = approved.map(({ invoice, nonce }) => {
      const row = db.prepare(
        'SELECT payment_id AS paymentId FROM mock_provider_events WHERE invoice_id = ?',
      ).get(invoice.invoiceId) as { paymentId: string }
      return { invoice, nonce, paymentId: row.paymentId }
    })
  } finally {
    db.close()
  }

  let reconciler = new InvoiceReconciler(dbPath)
  try {
    for (const [index, fixture] of fixtures.entries()) {
      const common = {
        invoiceId: fixture.invoice.invoiceId,
        authorizationNonce: fixture.nonce,
        paymentId: fixture.paymentId,
        amountMinor: fixture.invoice.amountMinor,
        currency: fixture.invoice.currency,
        beneficiary: fixture.invoice.beneficiary,
      }
      const view = reconciler.replay(fixture.invoice.invoiceId, [{
        schemaVersion: 1,
        source: 'synthetic-normalized',
        eventId: `evt-paid-isolated-${index}`,
        eventType: 'payout.transfer.paid',
        occurredAt: '2026-01-01T00:03:00.000Z',
        ...common,
      }], [{
        schemaVersion: 1,
        source: 'explicit-mock-beneficiary-confirmation',
        receiptId: `mock-beneficiary-receipt-isolated-${index}`,
        confirmedAt: '2026-01-01T00:04:00.000Z',
        ...common,
      }])
      assert.equal(view.confirmedBeneficiarySettlements, 1)
      assert.equal(view.eventCount, 1)
      assert.equal(view.beneficiarySettlement, 'confirmed')
    }
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    for (const fixture of fixtures) {
      const view = reconciler.reconcile(fixture.invoice.invoiceId)
      assert.equal(view?.confirmedBeneficiarySettlements, 1)
      assert.equal(view?.eventCount, 1)
      assert.equal(view?.beneficiarySettlement, 'confirmed')
      assert.deepEqual(view?.manualReviewReasons, [])
    }
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 2, events: 2, receipts: 2 })
})

test('equivalent paid event and receipt timestamps stay idempotent across reopen', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-paid-receipt-retry', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ], [receipt('mock-beneficiary-receipt-retry')])
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-paid-receipt-retry', 'payout.transfer.paid', '2026-01-01T00:03:00Z'),
    ], [receipt('mock-beneficiary-receipt-retry', {
      confirmedAt: '2026-01-01T00:04:00Z',
    })])
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    assert.equal(view.eventCount, 1)
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.deepEqual(view.manualReviewReasons, [])
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 1, receipts: 1 })
})

test('strictly later SENT after confirmed PAID requires manual review across reopen', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-paid-before-late-sent', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ], [receipt('mock-beneficiary-receipt-late-sent')])
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-sent-after-paid', 'payout.transfer.sent', '2026-01-01T00:04:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.beneficiarySettlement, 'manual_review')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.deepEqual(view.manualReviewReasons, ['CONTRADICTORY_PROVIDER_HISTORY'])
    assert.equal(view.eventCount, 2)
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 2, receipts: 1 })
})

test('a later mismatch rolls back the whole replay batch and permits a valid retry', (t) => {
  const { dbPath, invoiceId, event } = approvedInvoice(t)
  const reconciler = new InvoiceReconciler(dbPath)
  try {
    const processing = event(
      'evt-atomic-processing',
      'payout.transfer.processing',
      '2026-01-01T00:01:00.000Z',
    )
    assert.throws(() => reconciler.replay(invoiceId, [
      processing,
      event(
        'evt-atomic-mismatch',
        'payout.transfer.sent',
        '2026-01-01T00:02:00.000Z',
        { amountMinor: 4_901 },
      ),
    ]), /must all match/)
    assert.deepEqual(durableCounts(dbPath), { invoices: 0, events: 0, receipts: 0 })

    const view = reconciler.replay(invoiceId, [processing])
    assert.equal(view.providerStatus, 'processing')
    assert.equal(view.eventCount, 1)
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 1, receipts: 0 })
})

test('reconcile before replay returns an empty view without persisting rows', (t) => {
  const { dbPath, invoiceId } = approvedInvoice(t)
  const reconciler = new InvoiceReconciler(dbPath)
  try {
    const view = reconciler.reconcile(invoiceId)
    assert.ok(view)
    assert.equal(view.providerStatus, null)
    assert.equal(view.providerReportedPaid, false)
    assert.equal(view.receiptId, null)
    assert.equal(view.beneficiarySettlement, 'pending')
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.equal(view.eventCount, 0)
    assert.deepEqual(view.manualReviewReasons, [])
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 0, events: 0, receipts: 0 })
})

test('equivalent offset and Z timestamps keep paid event and receipt retries idempotent', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    let view = reconciler.replay(invoiceId, [
      event('evt-paid-offset-retry', 'payout.transfer.paid', '2026-01-01T02:03:00+02:00'),
    ], [receipt('mock-beneficiary-receipt-offset-retry', {
      confirmedAt: '2025-12-31T19:04:00-05:00',
    })])
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    view = reconciler.replay(invoiceId, [
      event('evt-paid-offset-retry', 'payout.transfer.paid', '2026-01-01T00:03:00.000Z'),
    ], [receipt('mock-beneficiary-receipt-offset-retry', {
      confirmedAt: '2026-01-01T00:04:00.000Z',
    })])
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    assert.equal(view.eventCount, 1)
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.deepEqual(view.manualReviewReasons, [])
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 1, receipts: 1 })
})

test('duplicate paid event and receipt entries in one batch stay idempotent across reopen', (t) => {
  const { dbPath, invoiceId, event, receipt } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    const paidEvent = event(
      'evt-paid-duplicate-in-batch',
      'payout.transfer.paid',
      '2026-01-01T00:03:00.000Z',
    )
    const paidReceipt = receipt('mock-beneficiary-receipt-duplicate-in-batch')
    const view = reconciler.replay(
      invoiceId,
      [paidEvent, paidEvent],
      [paidReceipt, paidReceipt],
    )
    assert.equal(view.providerStatus, 'paid')
    assert.equal(view.beneficiarySettlement, 'confirmed')
    assert.equal(view.confirmedBeneficiarySettlements, 1)
    assert.equal(view.eventCount, 1)
    assert.deepEqual(view.manualReviewReasons, [])
    assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 1, receipts: 1 })
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    assert.deepEqual(reconciler.reconcile(invoiceId), view)
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 1, receipts: 1 })
})

test('mixed failed and cancelled history stays manual review across reopen', (t) => {
  const { dbPath, invoiceId, event } = approvedInvoice(t)
  let reconciler = new InvoiceReconciler(dbPath)
  try {
    const view = reconciler.replay(invoiceId, [
      event('evt-failed-mixed-terminal', 'payout.transfer.failed', '2026-01-01T00:02:00.000Z'),
      event('evt-cancelled-mixed-terminal', 'payout.transfer.cancelled', '2026-01-01T00:03:00.000Z'),
    ])
    assert.equal(view.providerStatus, 'failed')
    assert.equal(view.providerReportedPaid, false)
    assert.equal(view.beneficiarySettlement, 'manual_review')
    assert.deepEqual(view.manualReviewReasons, ['CONTRADICTORY_PROVIDER_HISTORY'])
    assert.equal(view.confirmedBeneficiarySettlements, 0)
    assert.equal(view.eventCount, 2)
    reconciler.close()

    reconciler = new InvoiceReconciler(dbPath)
    assert.deepEqual(reconciler.reconcile(invoiceId), view)
  } finally {
    reconciler.close()
  }
  assert.deepEqual(durableCounts(dbPath), { invoices: 1, events: 2, receipts: 0 })
})
