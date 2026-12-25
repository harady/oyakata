// The lines a comment on several is about (src/renderer/src/diffLines.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUnifiedDiff } from '@oyakata/core'
import { linesBetween } from './renderer/src/diffLines.ts'

const { lines } = parseUnifiedDiff('@@ -1,3 +1,4 @@\n a\n-b\n+c\n+d\n e\n@@ -20,2 +21,2 @@\n x\n y')!
const at = (n: number) => lines.findIndex((l) => l.newNo === n)
const numbers = (from: number, to: number) => linesBetween(lines, from, to).map((l) => l.newNo)

test('the lines between are those of the file as changed, whichever end is first', () => {
  assert.deepEqual(numbers(at(1), at(3)), [1, 2, 3])
  assert.deepEqual(numbers(at(3), at(1)), [1, 2, 3])
  assert.deepEqual(numbers(at(2), at(2)), [2])
})

test('they end where the diff leaves lines out', () => {
  assert.deepEqual(numbers(at(3), at(22)), [3, 4])
  assert.deepEqual(numbers(at(22), at(3)), [21, 22])
})

test('they end before a line that takes no comment, and do not go on past it', () => {
  const but = (n: number) => (from: number, to: number) => linesBetween(lines, at(from), at(to), (l) => l.newNo !== n).map((l) => l.newNo)
  assert.deepEqual(but(3)(1, 4), [1, 2])
  assert.deepEqual(but(3)(4, 1), [4])
  assert.deepEqual(but(4)(1, 3), [1, 2, 3])
})
