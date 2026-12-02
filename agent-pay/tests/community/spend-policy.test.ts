// Run from agent-pay: npx vitest run tests/community/spend-policy.test.ts
import { expect, it } from 'vitest'
import {
  assertPolicyConsistency,
  validateSpendPolicy,
} from '../../src/sprint2/policy.js'

it('validates cumulative and per-transaction caps for a 100-unit envelope', () => {
  const maxAmount = 100
  const cumulativeCap = validateSpendPolicy({ mode: 'cumulative_cap' })
  const perTransactionCap = validateSpendPolicy({
    mode: 'per_tx_cap',
    perTxLimit: 25,
  })

  assertPolicyConsistency(cumulativeCap, maxAmount)
  assertPolicyConsistency(perTransactionCap, maxAmount)

  expect({ maxAmount, cumulativeCap, perTransactionCap }).toEqual({
    maxAmount: 100,
    cumulativeCap: { mode: 'cumulative_cap' },
    perTransactionCap: { mode: 'per_tx_cap', perTxLimit: 25 },
  })
})
