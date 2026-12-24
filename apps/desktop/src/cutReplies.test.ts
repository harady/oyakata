import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CutReply } from '@oyakata/core'
import { readCutReplies, withCutReply } from './renderer/src/cutReplies.ts'

const cut = (threadId: string, id: string, text = 'Half a'): CutReply => ({ threadId, at: 1, item: { kind: 'text', id: `cut:${id}`, text, messageId: id } })

test('replies cut short are kept by their conversation, each once, within a size', () => {
  let kept = withCutReply({}, cut('t-1', 'a'))
  kept = withCutReply(kept, cut('t-2', 'b'))
  kept = withCutReply(kept, cut('t-1', 'c'))
  kept = withCutReply(kept, cut('t-1', 'c'))
  assert.deepEqual(Object.entries(kept).map(([id, list]) => [id, list.map((c) => c.item.messageId)]), [['t-2', ['b']], ['t-1', ['a', 'c']]])
  // Too much in all: the conversation cut longest ago goes, never the one just cut.
  assert.deepEqual(Object.keys(withCutReply(kept, cut('t-3', 'd', 'x'.repeat(100)), 110)), ['t-3'])
})

test('what is kept is read back, and anything else is passed over', () => {
  assert.deepEqual(readCutReplies({ 't-1': [{ turnId: 'u-1', at: 5, messageId: 'a', text: 'Half a' }, { at: 'x' }, null], 't-2': 'no' }), {
    't-1': [{ threadId: 't-1', turnId: 'u-1', at: 5, item: { kind: 'text', id: 'cut:a', text: 'Half a', messageId: 'a' } }],
  })
  assert.deepEqual(readCutReplies(undefined), {})
})
