// Run only this example from agent-pay: npm test -- tests/community/ttl-policy.test.ts
import { expect, test } from 'vitest'
import { recommendedTTL } from '../../src/sprint2/ttl_policy.js'

test('reads the recommended approval lifetime for two USD amounts', () => {
  expect([
    recommendedTTL(2n, 'USD').validUntilOffset,
    recommendedTTL(25n, 'USD').validUntilOffset,
  ]).toEqual([300, 1800])
})
