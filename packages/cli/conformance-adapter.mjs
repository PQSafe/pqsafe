/**
 * conformance-adapter.mjs — Verifier adapter for @pqsafe/conformance dogfood CI
 *
 * Wraps the @noble/post-quantum ML-DSA-65 verifier (the same library used by
 * @pqsafe/cli internally) into the Verifier interface expected by pqsafe-conformance.
 *
 * Used by: .github/workflows/conformance.yml (monorepo dogfood run)
 * License: Apache-2.0
 */

import { createHash } from 'node:crypto'
import { verifySignature } from './dist/lib/signer.js'

export default {
  /**
   * @param {{ publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array }} input
   * @returns {Promise<{ valid: boolean, reason?: string }>}
   */
  async verify({ publicKey, message, signature }) {
    // AP2-PQ vectors sign the SHA-256 fingerprint of the canonical mandate.
    const fingerprint = createHash('sha256').update(message).digest()
    const valid = verifySignature(
      fingerprint,
      Buffer.from(signature).toString('hex'),
      Buffer.from(publicKey).toString('hex'),
    )
    return { valid }
  },
}
