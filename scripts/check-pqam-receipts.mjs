// Run with two trusted, dependency-installed pqam checkouts (old, then new).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dirs = process.argv.slice(2)
if (dirs.length !== 2) throw new Error('Usage: node scripts/check-pqam-receipts.mjs <old-pqam> <new-pqam>')
const [old, updated] = await Promise.all(dirs.map(dir =>
  import(pathToFileURL(resolve(dir, 'src/index.mjs')).href)))
const vectors = JSON.parse(await readFile(resolve(dirs[0], 'vectors/pqam-0.1.json'), 'utf8'))
const receipt = vectors.objects.receipt.object
assert.equal(receipt.type, 'receipt')
const { alg, pub } = vectors.keys['enforcer.pq']

// These deterministic test-only signers model the pair discussed in AP2 #250.
const signers = ['Ed25519', 'ML-DSA-65'].map(algorithm => {
  const seed = createHash('sha256').update('PQSafe public receipt example / ' + algorithm).digest()
  return old.signerFromSeed(algorithm, seed)
})
const hybrid = old.sign(old.body(receipt), signers)
const controls = [
  ['published enforcer receipt', receipt, [{ alg, pub }]],
  ['synthetic hybrid receipt', hybrid, signers.map(signer => old.publicKey(signer))],
]
for (const [name, signed, keys] of controls) {
  const serialized = JSON.stringify(signed)
  const digest = createHash('sha256').update(serialized).digest('hex')
  for (const [version, verifier] of [['old', old], ['updated', updated]]) {
    const result = verifier.verifyBy(JSON.parse(serialized), keys)
    assert.equal(result.ok, true, name + ' on ' + version + ': ' + JSON.stringify(result))
  }
  console.log(name + ': accepted on both revisions; signed JSON SHA-256 ' + digest)
}
