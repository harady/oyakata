import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FADE_STEP_MS, FADE_STEPS, fadeChunks, fadeStep } from './renderer/src/streamingFade.ts'

test('only what was added comes in, each addition on its own', () => {
  const first = fadeChunks([], '', 'Hello', 1000)
  assert.deepEqual(first, [{ from: 0, to: 5, born: 1000 }])
  assert.deepEqual(fadeChunks(first, 'Hello', 'Hello there', 1100), [{ from: 0, to: 5, born: 1000 }, { from: 5, to: 11, born: 1100 }])
})

test('a redrawn end is cut back, and finished chunks are dropped', () => {
  const chunks = [{ from: 0, to: 9, born: 1000 }]
  assert.deepEqual(fadeChunks(chunks, 'see **bol', 'see bold', 1050), [{ from: 0, to: 4, born: 1000 }, { from: 4, to: 8, born: 1050 }])
  assert.deepEqual(fadeChunks(chunks, 'see **bol', 'see **bol', 1000 + FADE_STEPS * FADE_STEP_MS), [])
})

test('the ink steps up and then is simply drawn', () => {
  assert.equal(fadeStep(1000, 1000), 0)
  assert.equal(fadeStep(1000, 1000 + FADE_STEP_MS * 2), 2)
  assert.equal(fadeStep(1000, 1000 + FADE_STEP_MS * FADE_STEPS), null)
})
