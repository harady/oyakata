import assert from 'node:assert/strict'
import test from 'node:test'

const stored = new Map<string, string>()
// Web Locks as a page has them: the Node that runs this may have none.
const locked: { name: string }[] = []
const waiting: { name: string }[] = []
let asked = 0
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async (name: string) => void locked.push({ name }), query: async () => (asked++, { held: locked, pending: waiting }) } } })
globalThis.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } as Storage
const { eachToItsOwn, gonePages, keepQueuedEdit, takeQueuedEdit } = await import('./renderer/src/queuedEdits.ts')

/** No page is gone; the one that left the change is. */
const NONE = new Set<string>()
const GONE = new Set(['gone'])
const KEY = 'oyakata.queuedEdits'
/** As a page now gone left it. */
const left = (edit: object) => stored.set(KEY, JSON.stringify({ s_a: { ...edit, page: 'gone' } }))

test('a page that changes nothing asks nothing of the locks, and holds one from when a change is opened', async () => {
  assert.deepEqual([...(await gonePages())], [])
  assert.deepEqual([locked.length, asked], [0, 0])
  // As a message is opened to be changed, before a word of it is kept.
  keepQueuedEdit('s_a', null)
  assert.equal(locked.length, 1)
})

test('a page whose lock is asked for and not yet given is there', async () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.deepEqual([...(await gonePages())], ['gone'])
  waiting.push({ name: 'oyakata.page.gone' })
  assert.deepEqual([...(await gonePages())], [])
  waiting.length = 0
  stored.clear()
})

test('a change kept after the pages were asked for is not taken', async () => {
  stored.clear()
  const gone = await gonePages()
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], gone), null)
  assert.equal(takeQueuedEdit('s_a', [], gone), null)
  assert.ok(stored.get(KEY)!.includes('rewritten'))
})

test('a change a page now gone left is taken once, with the message it is of', () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_b', [{ text: 'queued' }], GONE), null)
  assert.deepEqual(takeQueuedEdit('s_a', [{ text: 'another' }, { text: 'queued' }], GONE), { text: 'rewritten', message: { text: 'queued' } })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], GONE), null)
})

test('one whose message is not in the queue is forgotten, not taken for the same words queued later', () => {
  left({ text: 'rewritten', was: 'continue' })
  assert.equal(takeQueuedEdit('s_a', [], GONE), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'continue' }], GONE), null)
})

test('one of a Codex follow-up is not taken with the other queue', () => {
  left({ text: 'rewritten', was: 'queued', codex: true })
  assert.equal(takeQueuedEdit('s_a', [], GONE), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], GONE, true)?.text, 'rewritten')
})

test('a change under way in this page is not taken up, and is forgotten once there is none', () => {
  stored.clear()
  keepQueuedEdit('s_a', { text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], GONE), null)
  keepQueuedEdit('s_a', null)
  assert.deepEqual(JSON.parse(stored.get(KEY)!), {})
})

test('one a page still there keeps is left alone, and taken once that page is gone', () => {
  left({ text: 'rewritten', was: 'queued' })
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], NONE), null)
  assert.equal(takeQueuedEdit('s_a', [], NONE), null)
  assert.equal(takeQueuedEdit('s_a', [{ text: 'queued' }], GONE)?.text, 'rewritten')
})

test('of two messages with the same words, the one with the same files is taken', () => {
  const messages = [{ text: 'check', attachments: [{ path: 'A' }] }, { text: 'check', attachments: [{ path: 'B' }] }]
  for (const path of ['A', 'B']) {
    left({ text: 'recheck', was: 'check', files: [path] })
    assert.equal(takeQueuedEdit('s_a', messages, GONE)?.message.attachments[0]!.path, path)
  }
})

test('a page keeps its lock while it is there', async () => {
  keepQueuedEdit('s_a', { text: 'rewritten', was: 'queued' })
  assert.deepEqual(locked.map((l) => l.name), ['oyakata.page.' + (Object.values(JSON.parse(stored.get(KEY)!))[0] as { page: string }).page])
})

test('windows changing messages of one queue each keep their own, and each is taken up', async () => {
  stored.clear()
  // Another window's, then this page opens a change of its own and cancels it.
  stored.set(KEY, JSON.stringify({ 's_a\nthird': { text: 'third rewritten', was: 'third', page: 'third' }, s_a: { text: 'first rewritten', was: 'first', page: 'gone' } }))
  keepQueuedEdit('s_a', { text: 'mine', was: 'second' })
  keepQueuedEdit('s_a', null)
  const gone = new Set(['gone', 'third'])
  const messages = [{ text: 'first' }, { text: 'second' }, { text: 'third' }]
  const taken: string[] = []
  for (let one; (one = takeQueuedEdit('s_a', messages, gone)); ) {
    messages.splice(messages.indexOf(one.message), 1)
    taken.push(one.text)
  }
  assert.deepEqual(taken, ['third rewritten', 'first rewritten'])
  assert.deepEqual(messages, [{ text: 'second' }])
  stored.clear()
})

test('words being taken up are kept beside the change this page has under way', () => {
  stored.clear()
  keepQueuedEdit('s_a', { text: 'mine', was: 'second' }, true)
  keepQueuedEdit('s_a', { text: 'theirs', was: 'first' }, true, 'q_1')
  keepQueuedEdit('s_a', null, true, 'q_1')
  assert.deepEqual(Object.values(JSON.parse(stored.get(KEY)!) as Record<string, { text: string }>).map((e) => e.text), ['mine'])
  stored.clear()
})

test('two follow-ups of the same words, changed apart, are each taken with their own change', () => {
  const was = { was: 'check', codex: true, page: 'gone' }
  // Numbered as they were kept, and numbered anew by a start of the app.
  for (const ids of [[4, 5], [1, 2]]) {
    stored.set(KEY, JSON.stringify({ 's_a\none': { ...was, id: 4, text: 'first' }, 's_a\ntwo': { ...was, id: 5, text: 'second' }, 's_a\nthree': { ...was, id: 5, text: 'second too' } }))
    const messages = ids.map((id) => ({ id, text: 'check' }))
    const pick = eachToItsOwn<(typeof messages)[number]>()
    const taken: string[] = []
    for (let one; (one = takeQueuedEdit('s_a', messages, GONE, true, false, pick)); ) taken.push(one.message.id + ' ' + one.text)
    assert.deepEqual(taken, [ids[0] + ' first', ids[1] + ' second', ids[1] + ' second too'])
  }
})
