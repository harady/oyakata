import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DiffLine } from '@oyakata/core'
import { placeAfter } from './renderer/src/diffPlace.ts'

/** `+x`, `-x` or ` x` for each line. */
const diff = (...lines: string[]): DiffLine[] =>
  lines.map((l) => ({ kind: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx', text: l.slice(1) }))

test('a line keeps its place when lines change after it, and moves with those that come or go before it', () => {
  const before = diff(' a', '+b', ' c', ' d')
  assert.equal(placeAfter(before, diff(' a', '+b', ' c', '+new', ' d'), 2), 2)
  assert.equal(placeAfter(before, diff(' a', '+new', '+b', ' c', ' d'), 2), 3)
  assert.equal(placeAfter(before, diff(' a', ' c', ' d'), 3), 2)
  assert.equal(placeAfter(before, before, 2), 2)
})

test('a line between two changes is found again, the nearest one where several say the same', () => {
  const before = diff('+top', ' }', ' read', ' }', '+end')
  const now = diff('+top', '+more', ' }', ' read', ' }', '+other')
  assert.equal(placeAfter(before, now, 2), 3)
  assert.equal(placeAfter(before, now, 1), 2)
  assert.equal(placeAfter(before, now, 3), 4)
})

test('a line that is gone leaves the place it was at, within what is left', () => {
  assert.equal(placeAfter(diff(' a', '+gone', ' b', '+x'), diff(' a', '+other', ' b', '+y'), 1), 1)
  assert.equal(placeAfter(diff('+a', '+b', '+c'), diff('+z'), 2), 0)
  assert.equal(placeAfter(diff('+a'), [], 0), 0)
})
