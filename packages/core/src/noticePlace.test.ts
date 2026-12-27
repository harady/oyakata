import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noticePlace } from './noticePlace.ts'

const asked = (at: number) => [{ kind: 'user', at }, { kind: 'text' }]
const loaded = [...asked(10), ...asked(20)]
const all = { before: false, after: false }

test('a line that answers a message goes right after it', () => {
  assert.equal(noticePlace(loaded, 15, true, all), 1)
  assert.equal(noticePlace(loaded, 25, true, all), 3)
  assert.equal(noticePlace(loaded, 15, false, all), 2)
})

test('with only the end loaded, a line of an earlier message is left out', () => {
  assert.equal(noticePlace(loaded, 5, true, { before: true, after: false }), null)
  assert.equal(noticePlace(loaded, 15, true, { before: true, after: false }), 1)
})

test('with an earlier part loaded, a line of a later message is left out', () => {
  assert.equal(noticePlace(loaded, 25, true, { before: false, after: true }), null)
  assert.equal(noticePlace(loaded, 15, true, { before: false, after: true }), 1)
})
