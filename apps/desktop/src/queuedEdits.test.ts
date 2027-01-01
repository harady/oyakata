import assert from 'node:assert/strict'
import test from 'node:test'

const stored = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } as Storage
const { keepQueuedEdit, takeQueuedEdit } = await import('./renderer/src/queuedEdits.ts')

const KEY = 'oyakata.queuedEdits'
/** As a page now gone left it. */
const left = (edit: object) => stored.set(KEY, JSON.stringify({ s_a: { ...edit, page: 'gone' } }))

test('a change a page now gone left is taken once, with the message it is of', () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_b', [{ text: 'queued' }]), null)
  assert.deepEqual(takeQueuedEdit('s_a', [{ text: 'another' }, { text: 'queued' }]), { text: 'rewritten', message: { text: 'queued' } })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }]), null)
})

test('one whose message is not in the queue is forgotten, not taken for the same words queued later', () => {
  left({ text: 'rewritten', was: 'continue' })
  assert.equal(takeQueuedEdit('s_a', []), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'continue' }]), null)
})

test('one of a Codex follow-up is not taken with the other queue', () => {
  left({ text: 'rewritten', was: 'queued', codex: true })
  assert.equal(takeQueuedEdit('s_a', []), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], true)?.text, 'rewritten')
})

test('a change under way in this page is not taken up, and is forgotten once there is none', () => {
  stored.clear()
  keepQueuedEdit('s_a', { text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }]), null)
  keepQueuedEdit('s_a', null)
  assert.deepEqual(JSON.parse(stored.get(KEY)!), {})
})
