// Run only this example from agent-pay:
// npx vitest run tests/community/ap2-mandate.test.ts
// The expected output omits clock-derived validFrom and the derived nonce.

import { expect, it } from 'vitest'
import { ap2MandateToSpendEnvelope } from '../../src/adapters/ap2.js'

it('maps a synthetic AP2 payment mandate to receiver-readable fields', () => {
  const envelope = ap2MandateToSpendEnvelope(
    {
      type: 'payment',
      mandateId: 'mandate-example-001',
      merchantId: 'merchant-example',
      amount: 25,
      currency: 'usd',
      paymentMethod: { supportedMethods: 'offline-example' },
      recipientAddress: 'merchant-recipient-example',
      expiresAt: '2030-01-01T00:00:00Z',
      agentId: 'agent-example',
      issuerAddress: 'pq10000000000000000000000000000000000000000',
    },
    'pq10000000000000000000000000000000000000000',
  )

  const receiverView = {
    version: envelope.version,
    issuer: envelope.issuer,
    agent: envelope.agent,
    maxAmount: envelope.maxAmount,
    currency: envelope.currency,
    allowedRecipients: envelope.allowedRecipients,
    validUntil: envelope.validUntil,
  }

  expect(receiverView).toEqual({
    version: 1,
    issuer: 'pq10000000000000000000000000000000000000000',
    agent: 'agent-example',
    maxAmount: 25,
    currency: 'USD',
    allowedRecipients: ['merchant-recipient-example'],
    validUntil: 1893456000,
  })
})
