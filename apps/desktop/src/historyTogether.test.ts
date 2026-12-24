import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PastConversation } from '@oyakata/core'
import { historyTogether } from './main/historyTogether.ts'
import { HISTORY_MAX } from './shared/api.ts'

const some = (count: number, from: number) => Array.from({ length: count }, (_, i) => ({ id: `c${from - i}`, updatedAt: from - i }) as PastConversation)

test('those asked for take their place among those of files, and what is left out is said', () => {
  const list = historyTogether({ conversations: some(3, 10), more: false }, some(1, 9), 3)
  assert.deepEqual(list.conversations.map((c) => c.updatedAt), [10, 9, 9])
  assert.equal(list.more, true)
  assert.equal(historyTogether({ conversations: some(3, 10), more: false }, some(1, 9), 4).more, false)
  assert.equal(historyTogether({ conversations: some(3, 10), more: true }, some(1, 9), 4).more, true)
})

test('there are no more once the most there can be were asked for', () => {
  const list = historyTogether({ conversations: some(HISTORY_MAX, 10_000), more: false }, some(1, 9), HISTORY_MAX)
  assert.equal(list.conversations.length, HISTORY_MAX)
  assert.equal(list.more, false)
})
