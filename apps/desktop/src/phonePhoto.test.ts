import assert from 'node:assert/strict'
import test from 'node:test'
import { fitWithin, toBase64 } from './renderer/src/mobile/photo.ts'

test('a photo is made to fit its longest side, in the same shape, and never larger', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 })
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600 })
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 })
  assert.deepEqual(fitWithin(10000, 1, 1600), { width: 1600, height: 1 })
})

test('bytes become base64, whatever their number', () => {
  const big = new Uint8Array(200_000).map((_, i) => i % 251)
  assert.equal(toBase64(big), Buffer.from(big).toString('base64'))
  assert.equal(toBase64(new Uint8Array()), '')
})
