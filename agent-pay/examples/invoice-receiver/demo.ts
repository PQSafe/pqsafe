/**
 * Runnable offline invoice receiver demo. Requires Node 22.13+.
 * Run from agent-pay: npm run example:invoice-receiver
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { signEnvelope } from '../../src/envelope.js'
import type { SpendEnvelope } from '../../src/envelope.js'
import {
  DeterministicMockProvider,
  InvoiceReceiver,
  ReceiverRejection,
} from './receiver.js'
import type { InvoiceTerms } from './receiver.js'

const directory = mkdtempSync(join(tmpdir(), 'pqsafe-invoice-receiver-demo-'))
const dbPath = join(directory, 'receiver.sqlite')
const now = Math.floor(Date.now() / 1000)
const beneficiary = 'synthetic-supplier/deposit-account'
const nonce = '00000000000000000000000000000001'

// Fixed seed is deliberate: this is a synthetic demo key, never a real wallet key.
const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(0x04))
const issuer = `pq1${bytesToHex(keccak_256(publicKey).slice(0, 20))}`
const envelope: SpendEnvelope = {
  version: 1,
  issuer,
  agent: 'synthetic-buyer',
  maxAmount: 50,
  currency: 'USD',
  allowedRecipients: [beneficiary],
  validFrom: now - 1,
  validUntil: now + 3600,
  nonce,
}
const signed = signEnvelope(envelope, secretKey, publicKey)
const invoice: InvoiceTerms = {
  invoiceId: 'INV-DEMO-001',
  beneficiary,
  currency: 'USD',
  amountMinor: 4_900,
  expiresAt: envelope.validUntil,
}
const config = {
  trustedIssuerPublicKey: publicKey,
  trustedIssuerAddress: issuer,
  beneficiary,
  currency: 'USD',
}
const provider = new DeterministicMockProvider()
let receiver: InvoiceReceiver | undefined

try {
  receiver = new InvoiceReceiver(dbPath, config, { provider, now: () => now })
  receiver.registerInvoice(nonce, invoice)
  const first = receiver.receive(signed, invoice)
  assert.equal(first.providerEvent.eventType, 'deposit.accepted')
  assert.deepEqual(first.settlement, { status: 'pending' })
  assert.equal('confirmedAt' in first.settlement, false)
  assert.equal('settledAt' in first.settlement, false)
  receiver.close()
  receiver = undefined

  console.log('Offline invoice receiver (Node 22.13+, synthetic keys only)')
  console.log(`Database reopened at: ${dbPath}`)
  receiver = new InvoiceReceiver(dbPath, config, { provider, now: () => now + 1 })
  const retry = receiver.receive(signed, invoice)
  assert.deepEqual(retry, first)
  assert.equal(provider.calls, 1)

  console.log('\nReceipt returned identically after close/reopen and retry:')
  console.log(JSON.stringify(retry, null, 2))
  console.log('\nReconciliation joins the authorization and accepted provider event:')
  console.log(JSON.stringify(receiver.reconcileInvoice(invoice.invoiceId), null, 2))
  console.log(`\nMock provider calls: ${provider.calls} (duplicate made no second deposit)`)
  console.log('Settlement: pending; deposit.accepted confirms zero funds or settlements.')

  try {
    receiver.receive(signed, { ...invoice, invoiceId: 'INV-DEMO-002' })
  } catch (error) {
    assert.ok(error instanceof ReceiverRejection)
    assert.equal(error.code, 'MANDATE_ALREADY_CONSUMED')
    console.log(`Mandate reuse rejected: ${error.code}`)
  }
  console.log('\nNo final-settlement ingestion, real payment, network request, webhook, or external message was used.')
} finally {
  receiver?.close()
  rmSync(directory, { recursive: true, force: true })
}
