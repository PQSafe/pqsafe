// Run only this example from agent-pay: npm test -- tests/community/approval-bytes.test.ts
import { expect, test } from 'vitest'
import { canonicalJsonBytes } from '../../src/canonical.js'

test('independent receivers compare identical multilingual approval bytes after key reordering', () => {
  const receiverA = canonicalJsonBytes({
    approval: '承認 / موافقة',
    amount: 25,
    currency: 'EUR',
  })
  const receiverB = canonicalJsonBytes({
    currency: 'EUR',
    amount: 25,
    approval: '承認 / موافقة',
  })
  const expected = new TextEncoder().encode(
    '{"amount":25,"approval":"承認 / موافقة","currency":"EUR"}',
  )

  expect(receiverA).toEqual(expected)
  expect(receiverB).toEqual(expected)
  expect(receiverA).toEqual(receiverB)
})
