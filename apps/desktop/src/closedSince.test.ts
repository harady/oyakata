import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closedSince, noteClosed } from './renderer/src/closedSince.ts'

test('a tab closed after its file was asked for is known, one closed before is not', () => {
  noteClosed(['file:a'], 100)
  assert.equal(closedSince('file:a', 50), true)
  assert.equal(closedSince('file:a', 150), false)
  assert.equal(closedSince('file:never', 0), false)
})

test('the last time it was closed counts', () => {
  noteClosed(['file:b'], 100)
  noteClosed(['file:b'], 300)
  assert.equal(closedSince('file:b', 200), true)
})

test('a closing long past is let go', () => {
  noteClosed(['file:c'], 100)
  noteClosed([], 100 + 11 * 60_000)
  assert.equal(closedSince('file:c', 50), false)
})
