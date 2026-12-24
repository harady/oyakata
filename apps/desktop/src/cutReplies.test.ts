import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CutReply } from '@oyakata/core'
import { keepCutReply, keepOnlyCutReplies, readCutReplies, withCutReply } from './renderer/src/cutReplies.ts'

const cut = (threadId: string, id: string, text = 'Half a'): CutReply => ({ threadId, at: 1, item: { kind: 'text', id: `cut:${id}`, text, messageId: id } })

test('replies cut short are kept by their conversation, each once, within a size', () => {
  let kept = withCutReply({}, cut('t-1', 'a'))
  kept = withCutReply(kept, cut('t-2', 'b'))
  kept = withCutReply(kept, cut('t-1', 'c'))
  kept = withCutReply(kept, cut('t-1', 'c'))
  assert.deepEqual(Object.entries(kept).map(([id, list]) => [id, list.map((c) => c.item.messageId)]), [['t-2', ['b']], ['t-1', ['a', 'c']]])
  // Too much in all: the conversation cut longest ago goes, never the one just cut.
  assert.deepEqual(Object.keys(withCutReply(kept, cut('t-3', 'd', 'x'.repeat(100)), 110)), ['t-3'])
  // Too much of one conversation: its oldest go.
  assert.deepEqual(withCutReply(kept, cut('t-1', 'e', 'x'.repeat(100)), 1000, 110)['t-1']!.map((c) => c.item.messageId), ['c', 'e'])
})

test('a removed session takes what was kept of its conversation with it', (t) => {
  const store = new Map<string, string>()
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } })
  t.after(() => { delete (globalThis as { localStorage?: unknown }).localStorage })
  const ids = () => Object.keys(JSON.parse(store.get('oyakata.cutReplies')!) as object)
  keepCutReply(cut('t-1', 'a'))
  keepCutReply(cut('t-2', 'b'))
  keepOnlyCutReplies(new Set(['t-1', 't-2', 't-3']))
  assert.deepEqual(ids(), ['t-1', 't-2'])
  keepOnlyCutReplies(new Set(['t-2']))
  assert.deepEqual(ids(), ['t-2'])
})

test('what is kept is read back, and anything else is passed over', () => {
  assert.deepEqual(readCutReplies({ 't-1': [{ turnId: 'u-1', at: 5, messageId: 'a', text: 'Half a' }, { at: 'x' }, null], 't-2': 'no' }), {
    't-1': [{ threadId: 't-1', turnId: 'u-1', at: 5, item: { kind: 'text', id: 'cut:a', text: 'Half a', messageId: 'a' } }],
  })
  assert.deepEqual(readCutReplies(undefined), {})
})
