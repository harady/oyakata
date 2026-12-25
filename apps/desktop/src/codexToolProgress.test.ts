import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCodexServerLine, type ClaudeStreamEvent } from '@oyakata/core'
import { codexToolProgress } from './main/codexToolProgress.ts'

function chat() {
  const sent: ClaudeStreamEvent[] = []
  const updates = codexToolProgress((event) => sent.push(event))
  const say = (method: string, params: object) => {
    for (const event of parseCodexServerLine(JSON.stringify({ method, params }))) updates.accept(event)
  }
  return { sent, say, open: updates.open }
}

test('parallel calls report only their own changes until completion or interruption', () => {
  const { sent, say, open } = chat()
  open('here')
  const turn = { threadId: 'here', turnId: 'now' }
  const call = (id: string) => ({ ...turn, item: { type: 'mcpToolCall', id } })
  const progress = (itemId: string, message: string, changes = {}) =>
    say('item/mcpToolCall/progress', { ...turn, itemId, message, ...changes })
  say('turn/started', { threadId: 'here', turn: { id: 'now' } })
  say('item/started', call('a'))
  say('item/started', call('b'))
  progress('a', 'Another chat', { threadId: 'other' })
  progress('a', 'An old turn', { turnId: 'before' })
  progress('c', 'Unknown')
  assert.equal(sent.length, 0)
  progress('a', 'Reading')
  progress('b', 'Writing')
  progress('a', 'Reading')
  say('item/completed', call('b'))
  progress('b', 'Late')
  progress('a', 'Next page')
  say('turn/completed', { threadId: 'here', turn: { id: 'now', status: 'interrupted' } })
  progress('a', 'Too late')
  const base = { kind: 'codex-progress', threadId: 'here' }
  assert.deepEqual(sent, [
    { ...base, itemId: 'a', message: 'Reading' },
    { ...base, itemId: 'b', message: 'Writing' },
    { ...base, itemId: 'b' },
    { ...base, itemId: 'a', message: 'Next page' },
    { ...base, itemId: 'a' },
  ])
})
