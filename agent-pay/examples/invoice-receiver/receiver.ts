/**
 * Offline invoice receiver sandbox. This deliberately uses the SDK's signing and
 * verification primitives, not executeAgentPayment or any production rail.
 *
 * Requires Node 22.13+ for node:sqlite. All amounts are integer minor units.
 */

import { DatabaseSync } from 'node:sqlite'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { canonicalJsonString } from '../../src/canonical.js'
import { verifyEnvelope } from '../../src/envelope.js'
import type { SpendEnvelope } from '../../src/envelope.js'
import type { SignedEnvelope } from '../../src/types.js'

export type RejectionCode =
  | 'INVALID_APPROVAL'
  | 'INVALID_INVOICE'
  | 'UNTRUSTED_ISSUER'
  | 'APPROVAL_NOT_ACTIVE'
  | 'EXPIRED_APPROVAL'
  | 'UNREGISTERED_NONCE'
  | 'REGISTRATION_CONFLICT'
  | 'INVOICE_TERMS_MISMATCH'
  | 'OVER_LIMIT'
  | 'MANDATE_ALREADY_CONSUMED'
  | 'INVOICE_ALREADY_ACCEPTED'

export class ReceiverRejection extends Error {
  readonly code: RejectionCode

  constructor(code: RejectionCode, message: string) {
    super(message)
    this.name = 'ReceiverRejection'
    this.code = code
  }
}

export interface InvoiceTerms {
  invoiceId: string
  beneficiary: string
  currency: string
  amountMinor: number
  /** Unix seconds; must equal the signed envelope's validUntil. */
  expiresAt: number
}

export interface ReceiverConfig {
  /** Installed by the receiver out of band; signed.dsaPublicKey is never trusted. */
  trustedIssuerPublicKey: Uint8Array
  trustedIssuerAddress: string
  beneficiary: string
  currency: string
}

export interface MockDepositInput extends InvoiceTerms {
  nonce: string
}

export interface MockDeposit {
  providerEventId: string
  paymentId: string
}

export interface MockProvider {
  createDeposit(input: MockDepositInput): MockDeposit
}

/** Pure, deterministic IDs make the mock safe to reason about on retry. */
export class DeterministicMockProvider implements MockProvider {
  /** Test/demo instrumentation only; durable payment state lives in SQLite. */
  calls = 0

  createDeposit(input: MockDepositInput): MockDeposit {
    this.calls += 1
    const paymentDigest = sha256Hex(input.invoiceId)
    return {
      providerEventId: `mock_evt_${paymentDigest.slice(0, 32)}`,
      paymentId: `mock_pay_${paymentDigest.slice(0, 32)}`,
    }
  }
}

export interface InvoiceReceipt {
  schemaVersion: 1
  receiptId: string
  invoiceId: string
  amountMinor: number
  currency: string
  beneficiary: string
  authorization: {
    decision: 'authorized'
    nonce: string
    issuer: string
    authorizedAt: string
  }
  providerEvent: {
    provider: 'deterministic-mock'
    providerEventId: string
    paymentId: string
    eventType: 'deposit.accepted'
    status: 'accepted'
    occurredAt: string
  }
  /**
   * Acceptance is not settlement. The receiver has no final-settlement input and
   * therefore never returns a confirmed/settled timestamp.
   */
  settlement: {
    status: 'pending'
  }
}

export interface ReconciliationRecord {
  invoiceId: string
  authorizationNonce: string
  authorizationDecision: string
  providerEventId: string
  providerEventType: string
  providerEventStatus: string
  paymentId: string
  settlementStatus: 'pending'
  amountMinor: number
  currency: string
  beneficiary: string
}

interface RegistrationRow {
  nonce: string
  terms_json: string
}

interface AuthorizationRow {
  authorization_hash: string
  request_hash: string
  receipt_json: string
}

interface ProviderOptions {
  provider?: MockProvider
  now?: () => number
}

function sha256Hex(value: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(value)))
}

function isoAt(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString()
}

function reject(code: RejectionCode, message: string): never {
  throw new ReceiverRejection(code, message)
}

function validateTerms(terms: InvoiceTerms): void {
  if (
    !terms ||
    typeof terms.invoiceId !== 'string' || terms.invoiceId.length === 0 ||
    typeof terms.beneficiary !== 'string' || terms.beneficiary.length === 0 ||
    typeof terms.currency !== 'string' || terms.currency.length === 0 ||
    !Number.isSafeInteger(terms.amountMinor) || terms.amountMinor <= 0 ||
    !Number.isSafeInteger(terms.expiresAt) || terms.expiresAt <= 0
  ) {
    reject('INVALID_INVOICE', 'invoice terms must contain positive integer minor units and expiry')
  }
}

/** The sandbox uses two-decimal currencies; reject ambiguous floating point caps. */
function envelopeCapMinor(envelope: SpendEnvelope): number {
  const scaled = envelope.maxAmount * 100
  const rounded = Math.round(scaled)
  if (
    !Number.isFinite(scaled) ||
    !Number.isSafeInteger(rounded) ||
    Math.abs(scaled - rounded) > 1e-6
  ) {
    reject('INVALID_APPROVAL', 'envelope maxAmount must have at most two decimal places')
  }
  return rounded
}

export class InvoiceReceiver {
  readonly dbPath: string
  private readonly db: DatabaseSync
  private readonly config: ReceiverConfig
  private readonly provider: MockProvider
  private readonly now: () => number

  constructor(dbPath: string, config: ReceiverConfig, options: ProviderOptions = {}) {
    this.dbPath = dbPath
    this.config = {
      ...config,
      trustedIssuerPublicKey: Uint8Array.from(config.trustedIssuerPublicKey),
    }
    this.provider = options.provider ?? new DeterministicMockProvider()
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS invoice_registrations (
        nonce TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL,
        terms_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS authorizations (
        nonce TEXT PRIMARY KEY,
        authorization_hash TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision = 'authorized'),
        receipt_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mock_provider_events (
        provider_event_id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL UNIQUE,
        payment_id TEXT NOT NULL UNIQUE,
        authorization_nonce TEXT NOT NULL UNIQUE REFERENCES authorizations(nonce),
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency TEXT NOT NULL,
        beneficiary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        occurred_at INTEGER NOT NULL
      );

    `)
  }

  close(): void {
    this.db.close()
  }

  /**
   * Trusted local setup: persist the exact invoice terms approved for a signed nonce.
   * Re-registering identical terms is harmless; remapping a nonce is rejected.
   */
  registerInvoice(nonce: string, terms: InvoiceTerms): void {
    if (!/^[0-9a-f]{32}$/.test(nonce)) {
      reject('INVALID_APPROVAL', 'registration nonce must be 32 lowercase hex characters')
    }
    validateTerms(terms)
    if (terms.beneficiary !== this.config.beneficiary || terms.currency !== this.config.currency) {
      reject('INVOICE_TERMS_MISMATCH', 'registration must use receiver-configured beneficiary and currency')
    }

    const termsJson = canonicalJsonString(terms)
    this.inTransaction(() => {
      const existing = this.db.prepare(
        'SELECT nonce, terms_json FROM invoice_registrations WHERE nonce = ?',
      ).get(nonce) as RegistrationRow | undefined

      if (existing) {
        if (existing.terms_json !== termsJson) {
          reject('REGISTRATION_CONFLICT', 'signed nonce is already registered to different invoice terms')
        }
        return
      }

      this.db.prepare(
        'INSERT INTO invoice_registrations (nonce, invoice_id, terms_json) VALUES (?, ?, ?)',
      ).run(nonce, terms.invoiceId, termsJson)
    })
  }

  /**
   * Verify and authorize an invoice, then persist one accepted mock provider event.
   * Authorization and provider acceptance commit in one transaction. The returned
   * settlement remains pending: deposit.accepted confirms no funds or settlement.
   */
  receive(signed: SignedEnvelope, presentedTerms: InvoiceTerms): InvoiceReceipt {
    validateTerms(presentedTerms)
    const envelope = this.verifyApproval(signed)
    const authorizationHash = sha256Hex(canonicalJsonString(signed))
    const requestHash = sha256Hex(canonicalJsonString(presentedTerms))

    return this.inTransaction(() => {
      const existingAuthorization = this.db.prepare(
        'SELECT authorization_hash, request_hash, receipt_json FROM authorizations WHERE nonce = ?',
      ).get(envelope.nonce) as AuthorizationRow | undefined

      if (existingAuthorization) {
        if (
          existingAuthorization.authorization_hash === authorizationHash &&
          existingAuthorization.request_hash === requestHash
        ) {
          // Durable idempotency: no provider call, and the stored receipt is returned verbatim.
          return JSON.parse(existingAuthorization.receipt_json) as InvoiceReceipt
        }
        reject('MANDATE_ALREADY_CONSUMED', 'signed mandate was already used for another invoice request')
      }

      const registration = this.db.prepare(
        'SELECT nonce, terms_json FROM invoice_registrations WHERE nonce = ?',
      ).get(envelope.nonce) as RegistrationRow | undefined
      if (!registration) {
        reject('UNREGISTERED_NONCE', 'signed nonce has no receiver-registered invoice terms')
      }

      const approvedTerms = JSON.parse(registration.terms_json) as InvoiceTerms
      if (canonicalJsonString(approvedTerms) !== canonicalJsonString(presentedTerms)) {
        reject('INVOICE_TERMS_MISMATCH', 'presented invoice differs from receiver-approved terms')
      }
      if (approvedTerms.expiresAt !== envelope.validUntil) {
        reject('INVOICE_TERMS_MISMATCH', 'registered expiry must equal signed validUntil')
      }

      const now = Math.floor(this.now())
      if (now > approvedTerms.expiresAt) {
        reject('EXPIRED_APPROVAL', 'registered invoice approval has expired')
      }
      if (envelope.currency !== approvedTerms.currency || envelope.currency !== this.config.currency) {
        reject('INVOICE_TERMS_MISMATCH', 'signed currency differs from receiver-approved currency')
      }
      if (
        approvedTerms.beneficiary !== this.config.beneficiary ||
        !envelope.allowedRecipients.includes(approvedTerms.beneficiary)
      ) {
        reject('INVOICE_TERMS_MISMATCH', 'beneficiary is not receiver-configured and signed-allowlisted')
      }
      if (approvedTerms.amountMinor > envelopeCapMinor(envelope)) {
        reject('OVER_LIMIT', 'invoice amount exceeds signed envelope maxAmount')
      }

      const existingEvent = this.db.prepare(
        'SELECT provider_event_id FROM mock_provider_events WHERE invoice_id = ?',
      ).get(approvedTerms.invoiceId)
      if (existingEvent) {
        reject('INVOICE_ALREADY_ACCEPTED', 'invoice already has an accepted mock provider event')
      }

      const depositInput: MockDepositInput = { ...approvedTerms, nonce: envelope.nonce }
      const deposit = this.provider.createDeposit(depositInput)
      const receiptId = `rcpt_${sha256Hex(envelope.nonce).slice(0, 32)}`
      const receipt: InvoiceReceipt = {
        schemaVersion: 1,
        receiptId,
        invoiceId: approvedTerms.invoiceId,
        amountMinor: approvedTerms.amountMinor,
        currency: approvedTerms.currency,
        beneficiary: approvedTerms.beneficiary,
        authorization: {
          decision: 'authorized',
          nonce: envelope.nonce,
          issuer: envelope.issuer,
          authorizedAt: isoAt(now),
        },
        providerEvent: {
          provider: 'deterministic-mock',
          providerEventId: deposit.providerEventId,
          paymentId: deposit.paymentId,
          eventType: 'deposit.accepted',
          status: 'accepted',
          occurredAt: isoAt(now),
        },
        settlement: {
          status: 'pending',
        },
      }

      this.db.prepare(`
        INSERT INTO authorizations
          (nonce, authorization_hash, request_hash, invoice_id, decision, receipt_json, created_at)
        VALUES (?, ?, ?, ?, 'authorized', ?, ?)
      `).run(
        envelope.nonce,
        authorizationHash,
        requestHash,
        approvedTerms.invoiceId,
        canonicalJsonString(receipt),
        now,
      )
      this.db.prepare(`
        INSERT INTO mock_provider_events
          (provider_event_id, invoice_id, payment_id, authorization_nonce, event_type,
           status, amount_minor, currency, beneficiary, payload_json, occurred_at)
        VALUES (?, ?, ?, ?, 'deposit.accepted', 'accepted', ?, ?, ?, ?, ?)
      `).run(
        deposit.providerEventId,
        approvedTerms.invoiceId,
        deposit.paymentId,
        envelope.nonce,
        approvedTerms.amountMinor,
        approvedTerms.currency,
        approvedTerms.beneficiary,
        canonicalJsonString({ input: depositInput, result: deposit }),
        now,
      )
      return receipt
    })
  }

  /**
   * Join the durable authorization and accepted event. Settlement is explicitly
   * pending and has no row until separate final-settlement ingestion exists.
   */
  reconcileInvoice(invoiceId: string): ReconciliationRecord | undefined {
    const row = this.db.prepare(`
      SELECT
        a.invoice_id AS invoiceId,
        a.nonce AS authorizationNonce,
        a.decision AS authorizationDecision,
        p.provider_event_id AS providerEventId,
        p.event_type AS providerEventType,
        p.status AS providerEventStatus,
        p.payment_id AS paymentId,
        'pending' AS settlementStatus,
        p.amount_minor AS amountMinor,
        p.currency AS currency,
        p.beneficiary AS beneficiary
      FROM authorizations a
      JOIN mock_provider_events p ON p.authorization_nonce = a.nonce
      WHERE a.invoice_id = ?
    `).get(invoiceId) as ReconciliationRecord | undefined
    return row
  }

  private verifyApproval(signed: SignedEnvelope): SpendEnvelope {
    let envelope: SpendEnvelope
    try {
      // The explicit key argument is essential: never fall back to signed.dsaPublicKey.
      envelope = verifyEnvelope(signed, this.config.trustedIssuerPublicKey)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('expired')) {
        reject('EXPIRED_APPROVAL', message)
      }
      if (message.includes('not yet active')) {
        reject('APPROVAL_NOT_ACTIVE', message)
      }
      if (message.includes('signature verification failed')) {
        reject('UNTRUSTED_ISSUER', 'approval was not signed by the receiver-configured trusted issuer')
      }
      reject('INVALID_APPROVAL', message)
    }

    if (envelope.issuer !== this.config.trustedIssuerAddress) {
      reject('UNTRUSTED_ISSUER', 'signed issuer address is not receiver-configured')
    }
    if (envelope.rail !== undefined) {
      reject('INVALID_APPROVAL', 'This offline receiver cannot satisfy a named payment rail')
    }
    return envelope
  }

  private inTransaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      const result = operation()
      this.db.exec('COMMIT;')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;')
      } catch {
        // Preserve the original failure; SQLite will also roll back on close.
      }
      throw error
    }
  }
}
