import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LowMemory, lowLine } from './main/lowMemory.ts'

const TOTAL = 16_000
const line = lowLine(TOTAL)

test('the line is a share of the memory, up to a limit', () => {
  assert.ok(lowLine(8_000) < lowLine(16_000))
  assert.equal(lowLine(128_000), lowLine(256_000))
})

test('low only at two looks in a row', () => {
  const watch = new LowMemory()
  assert.equal(watch.look(0, line - 1, TOTAL), false)
  assert.equal(watch.look(2_000, line + 1, TOTAL), false)
  assert.equal(watch.look(4_000, line - 1, TOTAL), false)
  assert.equal(watch.look(6_000, line - 1, TOTAL), true)
  assert.equal(watch.low, true)
  assert.equal(watch.look(8_000, line - 1, TOTAL), false)
})

test('enough again only well over the line, for a while', () => {
  const watch = new LowMemory()
  watch.look(0, 0, TOTAL)
  watch.look(2_000, 0, TOTAL)
  assert.equal(watch.look(4_000, line * 2, TOTAL), false)
  assert.equal(watch.look(20_000, line * 1.2, TOTAL), false, 'near the line, it starts over')
  assert.equal(watch.look(22_000, line * 2, TOTAL), false)
  assert.equal(watch.look(51_000, line * 2, TOTAL), false)
  assert.equal(watch.look(52_000, line * 2, TOTAL), true)
  assert.equal(watch.low, false)
})
