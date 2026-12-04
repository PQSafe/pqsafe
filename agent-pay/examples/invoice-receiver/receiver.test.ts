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
import type { SignedEnvelope } from '../../src/types.js'
import { canonicalJsonString } from '../../src/canonical.js'
import {
  DeterministicMockProvider,
  InvoiceReceiver,
  ReceiverRejection,
} from './receiver.js'
import type {
  InvoiceTerms,
  MockDeposit,
  MockDepositInput,
  ReceiverConfig,
  RejectionCode,
} from './receiver.js'

const NOW = Math.floor(Date.now() / 1000)
const BENEFICIARY = 'synthetic-supplier/deposit-account'
const OTHER_BENEFICIARY = 'synthetic-other/recipient'

function syntheticKeypair(seedByte: number) {
  const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(seedByte))
  return {
    publicKey,
    secretKey,
    address: `pq1${bytesToHex(keccak_256(publicKey).slice(0, 20))}`,
  }
}

const trustedIssuer = syntheticKeypair(0x11)
const wrongIssuer = syntheticKeypair(0x22)
let nextNonce = 1

function nonce(): string {
  const value = nextNonce.toString(16).padStart(32, '0')
  nextNonce += 1
  return value
}

function receiverConfig(): ReceiverConfig {
  return {
    trustedIssuerPublicKey: trustedIssuer.publicKey,
    trustedIssuerAddress: trustedIssuer.address,
    beneficiary: BENEFICIARY,
    currency: 'USD',
  }
}

interface ApprovalOptions {
  rail?: SpendEnvelope['rail']
  nonce: string
  keys?: typeof trustedIssuer
  issuerAddress?: string
  cap?: number
  currency?: string
  recipient?: string
  validFrom?: number
  validUntil?: number
}

function approval(options: ApprovalOptions): SignedEnvelope {
  const keys = options.keys ?? trustedIssuer
  const envelope: SpendEnvelope = {
    ...(options.rail ? { rail: options.rail } : {}),
    version: 1,
    issuer: options.issuerAddress ?? keys.address,
    agent: 'synthetic-buyer',
    maxAmount: options.cap ?? 125,
    currency: options.currency ?? 'USD',
    allowedRecipients: [options.recipient ?? BENEFICIARY],
    validFrom: options.validFrom ?? NOW - 60,
    validUntil: options.validUntil ?? NOW + 3600,
    nonce: options.nonce,
  }
  return signEnvelope(envelope, keys.secretKey, keys.publicKey)
}

function termsFor(signed: SignedEnvelope, invoiceId = 'INV-SYNTHETIC-001'): InvoiceTerms {
  const envelope = JSON.parse(signed.envelopeJson) as SpendEnvelope
  return {
    invoiceId,
    beneficiary: BENEFICIARY,
    currency: 'USD',
    amountMinor: 12_500,
    expiresAt: envelope.validUntil,
  }
}

function sandbox(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'pqsafe-invoice-receiver-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return { directory, dbPath: join(directory, 'receiver.sqlite') }
}

function assertRejected(code: RejectionCode, operation: () => unknown): void {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof ReceiverRejection, `expected ReceiverRejection, got ${String(error)}`)
    assert.equal(error.code, code)
    return true
  })
}

function durableCounts(dbPath: string, invoiceId: string) {
  const db = new DatabaseSync(dbPath)
  try {
    const authorizations = db.prepare(
      'SELECT COUNT(*) AS count FROM authorizations WHERE invoice_id = ?',
    ).get(invoiceId) as { count: number }
    const events = db.prepare(
      'SELECT COUNT(*) AS count FROM mock_provider_events WHERE invoice_id = ?',
    ).get(invoiceId) as { count: number }
    return {
      authorizations: authorizations.count,
      events: events.count,
    }
  } finally {
    db.close()
  }
}

test('accepted event stays pending and duplicate retry after reopening returns the identical receipt', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce() })
  const terms = termsFor(signed)

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
  // Repeating identical trusted setup does not create another registration.
  receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
  const first = receiver.receive(signed, terms)
  assert.equal(first.providerEvent.eventType, 'deposit.accepted')
  assert.equal(first.providerEvent.status, 'accepted')
  assert.deepEqual(
    first.settlement,
    { status: 'pending' },
    'deposit.accepted confirms zero funds and zero settlements',
  )
  assert.equal('confirmedAt' in first.settlement, false)
  assert.equal('settledAt' in first.settlement, false)
  assert.deepEqual(
    durableCounts(dbPath, terms.invoiceId),
    { authorizations: 1, events: 1 },
    'the accepted event has no completed settlement record',
  )
  receiver.close()

  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 30 })
  try {
    const retry = receiver.receive(signed, terms)
    assert.deepEqual(retry, first)
    assert.equal(canonicalJsonString(retry), canonicalJsonString(first))
    assert.equal(provider.calls, 1, 'retry must not invoke the provider again')
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })

    const reconciliation = receiver.reconcileInvoice(terms.invoiceId)
    assert.ok(reconciliation)
    assert.equal(reconciliation.authorizationDecision, 'authorized')
    assert.equal(reconciliation.providerEventType, 'deposit.accepted')
    assert.equal(reconciliation.providerEventStatus, 'accepted')
    assert.equal(reconciliation.settlementStatus, 'pending')
    assert.equal(reconciliation.paymentId, first.providerEvent.paymentId)
    assert.equal(reconciliation.providerEventId, first.providerEvent.providerEventId)
    assert.equal(reconciliation.amountMinor, 12_500)
  } finally {
    receiver.close()
  }
})

test('a consumed mandate cannot be reused for another invoice, recipient, or amount', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const signed = approval({ nonce: nonce() })
    const nonceValue = JSON.parse(signed.envelopeJson).nonce as string
    const terms = termsFor(signed)
    receiver.registerInvoice(nonceValue, terms)
    receiver.receive(signed, terms)

    assertRejected('MANDATE_ALREADY_CONSUMED', () =>
      receiver.receive(signed, { ...terms, invoiceId: 'INV-OTHER' }))
    assertRejected('MANDATE_ALREADY_CONSUMED', () =>
      receiver.receive(signed, { ...terms, beneficiary: OTHER_BENEFICIARY }))
    assertRejected('MANDATE_ALREADY_CONSUMED', () =>
      receiver.receive(signed, { ...terms, amountMinor: 12_499 }))
    assertRejected('REGISTRATION_CONFLICT', () =>
      receiver.registerInvoice(nonceValue, { ...terms, invoiceId: 'INV-REMAPPED' }))
    assert.equal(provider.calls, 1)
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('a second valid mandate for the same invoice cannot create a second deposit', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const first = approval({ nonce: nonce() })
    const second = approval({ nonce: nonce() })
    const firstTerms = termsFor(first)
    const secondTerms = termsFor(second)
    receiver.registerInvoice(JSON.parse(first.envelopeJson).nonce, firstTerms)
    receiver.registerInvoice(JSON.parse(second.envelopeJson).nonce, secondTerms)
    const receipt = receiver.receive(first, firstTerms)

    assertRejected('INVOICE_ALREADY_ACCEPTED', () => receiver.receive(second, secondTerms))
    assert.equal(provider.calls, 1)
    assert.deepEqual(receiver.receive(first, firstTerms), receipt)
    assert.deepEqual(durableCounts(dbPath, firstTerms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('wrong issuer keys and issuer addresses are rejected despite incoming key material', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const wrongKeyApproval = approval({ nonce: nonce(), keys: wrongIssuer })
    const wrongKeyTerms = termsFor(wrongKeyApproval)
    receiver.registerInvoice(JSON.parse(wrongKeyApproval.envelopeJson).nonce, wrongKeyTerms)
    assertRejected('UNTRUSTED_ISSUER', () => receiver.receive(wrongKeyApproval, wrongKeyTerms))

    // Even a valid trusted signature cannot assert a different signed issuer address.
    const wrongAddressApproval = approval({
      nonce: nonce(),
      issuerAddress: wrongIssuer.address,
    })
    const wrongAddressTerms = termsFor(wrongAddressApproval)
    receiver.registerInvoice(JSON.parse(wrongAddressApproval.envelopeJson).nonce, wrongAddressTerms)
    assertRejected('UNTRUSTED_ISSUER', () => receiver.receive(wrongAddressApproval, wrongAddressTerms))
    assert.equal(provider.calls, 0)
  } finally {
    receiver.close()
  }
})

test('expired approvals are rejected before provider activity', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const signed = approval({
      nonce: nonce(),
      validFrom: NOW - 120,
      validUntil: NOW - 1,
    })
    const terms = termsFor(signed)
    receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
    assertRejected('EXPIRED_APPROVAL', () => receiver.receive(signed, terms))
    assert.equal(provider.calls, 0)
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 0,
      events: 0,
    })
  } finally {
    receiver.close()
  }
})

test('over-limit invoices are rejected before provider activity', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const signed = approval({ nonce: nonce(), cap: 124.99 })
    const terms = termsFor(signed)
    receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
    assertRejected('OVER_LIMIT', () => receiver.receive(signed, terms))
    assert.equal(provider.calls, 0)
  } finally {
    receiver.close()
  }
})

test('presented terms must match the registered invoice and signed beneficiary and currency', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    const changedAmount = approval({ nonce: nonce() })
    const changedAmountTerms = termsFor(changedAmount, 'INV-AMOUNT')
    receiver.registerInvoice(JSON.parse(changedAmount.envelopeJson).nonce, changedAmountTerms)
    assertRejected('INVOICE_TERMS_MISMATCH', () =>
      receiver.receive(changedAmount, { ...changedAmountTerms, amountMinor: 12_501 }))

    const wrongRecipient = approval({ nonce: nonce(), recipient: OTHER_BENEFICIARY })
    const wrongRecipientTerms = termsFor(wrongRecipient, 'INV-RECIPIENT')
    receiver.registerInvoice(JSON.parse(wrongRecipient.envelopeJson).nonce, wrongRecipientTerms)
    assertRejected('INVOICE_TERMS_MISMATCH', () => receiver.receive(wrongRecipient, wrongRecipientTerms))

    const wrongCurrency = approval({ nonce: nonce(), currency: 'EUR' })
    const wrongCurrencyTerms = termsFor(wrongCurrency, 'INV-CURRENCY')
    receiver.registerInvoice(JSON.parse(wrongCurrency.envelopeJson).nonce, wrongCurrencyTerms)
    assertRejected('INVOICE_TERMS_MISMATCH', () => receiver.receive(wrongCurrency, wrongCurrencyTerms))
    assert.equal(provider.calls, 0)
  } finally {
    receiver.close()
  }
})

test('a provider failure rolls back its authorization and can be retried safely', (t) => {
  const { dbPath } = sandbox(t)
  const signed = approval({ nonce: nonce() })
  const terms = termsFor(signed, 'INV-ATOMIC')
  let shouldFail = true
  const deterministic = new DeterministicMockProvider()
  const provider = {
    createDeposit(input: MockDepositInput): MockDeposit {
      if (shouldFail) throw new Error('synthetic provider failure')
      return deterministic.createDeposit(input)
    },
  }

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
  assert.throws(() => receiver.receive(signed, terms), /synthetic provider failure/)
  assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
    authorizations: 0,
    events: 0,
  })
  receiver.close()

  shouldFail = false
  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 1 })
  try {
    const receipt = receiver.receive(signed, terms)
    assert.deepEqual(receipt.settlement, { status: 'pending' })
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('the offline receiver cannot silently substitute a mock for a signed rail', (t) => {
  const { dbPath } = sandbox(t)
  const signed = approval({ nonce: nonce(), rail: 'airwallex' })
  const terms = termsFor(signed)
  const receiver = new InvoiceReceiver(dbPath, receiverConfig())
  try {
    receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
    assertRejected('INVALID_APPROVAL', () => receiver.receive(signed, terms))
    assert.equal(receiver.reconcileInvoice(terms.invoiceId), undefined)
  } finally {
    receiver.close()
  }
})

test('two authorized invoices retain separate receipts and reconciliation after reopen', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const first = approval({ nonce: nonce() })
  const second = approval({ nonce: nonce() })
  const firstTerms = termsFor(first, 'INV-RESTART-001')
  const secondTerms = { ...termsFor(second, 'INV-RESTART-002'), amountMinor: 12_400 }

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(JSON.parse(first.envelopeJson).nonce, firstTerms)
  receiver.registerInvoice(JSON.parse(second.envelopeJson).nonce, secondTerms)
  const firstReceipt = receiver.receive(first, firstTerms)
  const secondReceipt = receiver.receive(second, secondTerms)
  assert.notEqual(firstReceipt.receiptId, secondReceipt.receiptId)
  assert.notEqual(firstReceipt.providerEvent.providerEventId, secondReceipt.providerEvent.providerEventId)
  assert.notEqual(firstReceipt.providerEvent.paymentId, secondReceipt.providerEvent.paymentId)
  assert.equal(provider.calls, 2)
  receiver.close()

  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 30 })
  try {
    // Retry in the opposite order to exercise lookup by each invoice's own mandate.
    assert.deepEqual(receiver.receive(second, secondTerms), secondReceipt)
    assert.deepEqual(receiver.receive(first, firstTerms), firstReceipt)
    assert.equal(provider.calls, 2, 'neither durable retry may invoke the provider again')

    for (const [terms, receipt] of [
      [firstTerms, firstReceipt],
      [secondTerms, secondReceipt],
    ] as const) {
      assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
        authorizations: 1,
        events: 1,
      })
      const reconciliation = receiver.reconcileInvoice(terms.invoiceId)
      assert.ok(reconciliation)
      assert.equal(reconciliation.invoiceId, receipt.invoiceId)
      assert.equal(reconciliation.authorizationNonce, receipt.authorization.nonce)
      assert.equal(reconciliation.providerEventId, receipt.providerEvent.providerEventId)
      assert.equal(reconciliation.paymentId, receipt.providerEvent.paymentId)
      assert.equal(reconciliation.amountMinor, receipt.amountMinor)
      assert.equal(reconciliation.settlementStatus, 'pending')
    }
  } finally {
    receiver.close()
  }
})

test('an approval is accepted when both validity boundaries equal the current timestamp', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const boundary = NOW
  t.mock.method(Date, 'now', () => boundary * 1000)
  const signed = approval({
    nonce: nonce(),
    validFrom: boundary,
    validUntil: boundary,
  })
  const terms = termsFor(signed, 'INV-VALIDITY-BOUNDARY')
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), {
    provider,
    now: () => boundary,
  })
  try {
    receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
    const receipt = receiver.receive(signed, terms)
    assert.equal(receipt.authorization.decision, 'authorized')
    assert.equal(receipt.providerEvent.eventType, 'deposit.accepted')
    assert.equal(receipt.providerEvent.status, 'accepted')
    assert.deepEqual(receipt.settlement, { status: 'pending' })
    assert.equal(provider.calls, 1)
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('an invoice exactly at a two-decimal cap is authorized and retries identically', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce(), cap: 49.99 })
  const terms = { ...termsFor(signed, 'INV-CAP-BOUNDARY'), amountMinor: 4_999 }

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
  const first = receiver.receive(signed, terms)
  assert.equal(first.amountMinor, 4_999)
  assert.equal(first.authorization.decision, 'authorized')
  assert.equal(first.providerEvent.eventType, 'deposit.accepted')
  assert.equal(first.providerEvent.status, 'accepted')
  assert.deepEqual(first.settlement, { status: 'pending' })
  assert.equal(provider.calls, 1)
  assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
    authorizations: 1,
    events: 1,
  })
  receiver.close()

  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 30 })
  try {
    const retry = receiver.receive(signed, terms)
    assert.deepEqual(retry, first)
    assert.equal(canonicalJsonString(retry), canonicalJsonString(first))
    assert.equal(provider.calls, 1, 'retry must not invoke the provider again')
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('a valid signed approval requires explicit invoice registration', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce() })
  const terms = termsFor(signed, 'INV-UNREGISTERED')
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    assertRejected('UNREGISTERED_NONCE', () => receiver.receive(signed, terms))
    assert.equal(provider.calls, 0)
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 0,
      events: 0,
    })
    assert.equal(receiver.reconcileInvoice(terms.invoiceId), undefined)
  } finally {
    receiver.close()
  }
})

test('equivalent key-reordered terms retry identically after reopening', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce() })
  const nonceValue = JSON.parse(signed.envelopeJson).nonce as string
  const terms = termsFor(signed, 'INV-KEY-ORDER')
  const reorderedTerms: InvoiceTerms = {
    expiresAt: terms.expiresAt,
    amountMinor: terms.amountMinor,
    currency: terms.currency,
    beneficiary: terms.beneficiary,
    invoiceId: terms.invoiceId,
  }

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(nonceValue, terms)
  receiver.registerInvoice(nonceValue, reorderedTerms)
  const first = receiver.receive(signed, reorderedTerms)
  assert.equal(provider.calls, 1)
  receiver.close()

  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 30 })
  try {
    const retry = receiver.receive(signed, reorderedTerms)
    assert.deepEqual(retry, first)
    assert.equal(canonicalJsonString(retry), canonicalJsonString(first))
    assert.equal(provider.calls, 1, 'retry must not invoke the provider again')
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('registration survives reopening before authorization and an identical retry', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce() })
  const nonceValue = JSON.parse(signed.envelopeJson).nonce as string
  const terms = termsFor(signed, 'INV-REGISTERED-RESTART')

  let receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  receiver.registerInvoice(nonceValue, terms)
  assert.equal(provider.calls, 0)
  assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
    authorizations: 0,
    events: 0,
  })
  receiver.close()

  receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW + 30 })
  try {
    const first = receiver.receive(signed, terms)
    assert.equal(first.authorization.decision, 'authorized')
    assert.equal(first.providerEvent.eventType, 'deposit.accepted')
    assert.equal(first.providerEvent.status, 'accepted')
    assert.deepEqual(first.settlement, { status: 'pending' })

    const retry = receiver.receive(signed, terms)
    assert.deepEqual(retry, first)
    assert.equal(canonicalJsonString(retry), canonicalJsonString(first))
    assert.equal(provider.calls, 1, 'the initial receive and retry must share one provider call')
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 1,
      events: 1,
    })
  } finally {
    receiver.close()
  }
})

test('a cap with more than two decimal places is rejected before provider activity', (t) => {
  const { dbPath } = sandbox(t)
  const provider = new DeterministicMockProvider()
  const signed = approval({ nonce: nonce(), cap: 49.999 })
  const terms = { ...termsFor(signed, 'INV-FRACTIONAL-CAP'), amountMinor: 4_999 }
  const receiver = new InvoiceReceiver(dbPath, receiverConfig(), { provider, now: () => NOW })
  try {
    receiver.registerInvoice(JSON.parse(signed.envelopeJson).nonce, terms)
    assertRejected('INVALID_APPROVAL', () => receiver.receive(signed, terms))
    assert.equal(provider.calls, 0)
    assert.deepEqual(durableCounts(dbPath, terms.invoiceId), {
      authorizations: 0,
      events: 0,
    })
  } finally {
    receiver.close()
  }
})
