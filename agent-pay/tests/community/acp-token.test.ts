// Run only this example from agent-pay: npm test -- tests/community/acp-token.test.ts

import { expect, it } from 'vitest'
import { acpTokenToSpendEnvelope } from '../../src/adapters/acp.js'

it('converts a synthetic ACP token and keeps only the supported envelope fields', () => {
  const envelope = acpTokenToSpendEnvelope(
    {
      id: 'abc',
      object: 'shared_payment_token',
      paymentMethod: 'pm_synthetic',
      customer: 'cus_synthetic',
      agentId: 'agent_synthetic',
      usageLimits: {
        maxTotalAmount: 50000,
        maxAmountPerTransaction: 12500,
        allowedMerchantCategories: ['5411'],
        allowedMerchants: ['acct_synthetic'],
        blockedMerchants: ['acct_not_mapped'],
        maxUseCount: 3,
        expiresAt: '2024-01-01T00:00:00Z',
        allowedCountries: ['US'],
        currency: 'usd',
      },
      active: true,
      amountUsed: 2500,
      currency: 'USD',
      created: 1700000000,
      lastUsed: 1699999999,
      metadata: { purpose: 'offline-example' },
    },
    'pq1_synthetic_issuer',
  )

  expect(envelope).toEqual({
    version: 1,
    issuer: 'pq1_synthetic_issuer',
    agent: 'agent_synthetic',
    maxAmount: 125,
    currency: 'USD',
    allowedRecipients: ['acct_synthetic'],
    validFrom: 1700000000,
    validUntil: 1704067200,
    nonce: 'ba7816bf8f01cfea414140de5dae2223',
    rail: 'stripe',
  })
})
