import assert from 'node:assert/strict'
import test from 'node:test'

const stored = new Map<string, string>()
// Web Locks as a page has them: the Node that runs this may have none.
const locked: { name: string }[] = []
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async (name: string) => void locked.push({ name }), query: async () => ({ held: locked }) } } })
globalThis.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } as Storage
const { keepQueuedEdit, takeQueuedEdit } = await import('./renderer/src/queuedEdits.ts')

const NONE = new Set<string>()
const KEY = 'oyakata.queuedEdits'
/** As a page now gone left it. */
const left = (edit: object) => stored.set(KEY, JSON.stringify({ s_a: { ...edit, page: 'gone' } }))

test('a change a page now gone left is taken once, with the message it is of', () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_b', [{ text: 'queued' }], NONE), null)
  assert.deepEqual(takeQueuedEdit('s_a', [{ text: 'another' }, { text: 'queued' }], NONE), { text: 'rewritten', message: { text: 'queued' } })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], NONE), null)
})

test('one whose message is not in the queue is forgotten, not taken for the same words queued later', () => {
  left({ text: 'rewritten', was: 'continue' })
  assert.equal(takeQueuedEdit('s_a', [], NONE), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'continue' }], NONE), null)
})

test('one of a Codex follow-up is not taken with the other queue', () => {
  left({ text: 'rewritten', was: 'queued', codex: true })
  assert.equal(takeQueuedEdit('s_a', [], NONE), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], NONE, true)?.text, 'rewritten')
})

test('a change under way in this page is not taken up, and is forgotten once there is none', () => {
  stored.clear()
  keepQueuedEdit('s_a', { text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], NONE), null)
  keepQueuedEdit('s_a', null)
  assert.deepEqual(JSON.parse(stored.get(KEY)!), {})
})

test('one a page still there keeps is left alone, and taken once that page is gone', () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], new Set(['gone'])), null)
  assert.equal(takeQueuedEdit('s_a', [], new Set(['gone'])), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], NONE)?.text, 'rewritten')
})

test('of two messages with the same words, the one with the same files is taken', () => {
  const messages = [{ text: 'check', attachments: [{ path: 'A' }] }, { text: 'check', attachments: [{ path: 'B' }] }]
  for (const path of ['A', 'B']) {
    left({ text: 'recheck', was: 'check', files: [path] })
    assert.equal(takeQueuedEdit('s_a', messages, NONE)?.message.attachments[0]!.path, path)
  }
})

test('a page keeps its lock while it is there', async () => {
  const { livePages } = await import('./renderer/src/queuedEdits.ts')
  keepQueuedEdit('s_a', { text: 'rewritten', was: 'queued' })
  assert.ok((await livePages()).has(JSON.parse(stored.get(KEY)!).s_a.page))
})
