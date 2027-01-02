import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepRecent } from './keptRecent.ts'

test('lets go of the entry used longest ago, not the one just written again', () => {
  const map = new Map<string, number>()
  keepRecent(map, 'a', 1, 2)
  keepRecent(map, 'b', 2, 2)
  keepRecent(map, 'a', 3, 2)
  keepRecent(map, 'c', 4, 2)
  assert.deepEqual([...map], [['a', 3], ['c', 4]])
})
