import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DiffLine } from '@oyakata/core'
import { lineToOpen, placeAfter } from './renderer/src/diffPlace.ts'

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

test('a file opens on the change in sight, the one stepped to first', () => {
  const numbers = (lines: DiffLine[], from = 1): DiffLine[] => lines.map((l) => (l.kind === 'del' || l.kind === 'gap' ? l : { ...l, newNo: from++ }))
  const lines = numbers(diff(' a', '+b', ' c', '-gone', '+d', ' e', '+f'))
  const from = (first: number, last = lines.length) => (at: number) => at >= first && at <= last
  assert.equal(lineToOpen(lines, from(0)), 2)
  assert.equal(lineToOpen(lines, from(2)), 4)
  assert.equal(lineToOpen(lines, from(0), 6), 6)
  assert.equal(lineToOpen(lines, from(0, 4), 6), 2)
  assert.equal(lineToOpen(lines, from(5, 5)), 5)
  assert.equal(lineToOpen(lines, () => false), undefined)
  // The last lines taken out: the line left before them. A file with nothing left has none.
  assert.equal(lineToOpen(numbers(diff(' a', ' b', '-c')), (at) => at === 2), 2)
  assert.equal(lineToOpen(diff('-a'), () => true), undefined)
})
