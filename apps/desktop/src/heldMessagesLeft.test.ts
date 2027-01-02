import assert from 'node:assert/strict'
import { test } from 'node:test'

const stored = new Map<string, string>()
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async () => {}, query: async () => ({ held: [] }) } } })
globalThis.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } as Storage
const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
const { heldOf, setEditTaker, setQueueKeeper, takeLeftQueues } = await import('./renderer/src/heldMessages.ts')

const KEY = 'oyakata.queuedEdits'
setChatTerminal({ statusOf: () => 'working' } as never)
const taken: string[] = []
setEditTaker((_id, text) => void taken.push(text))
const files = (path: string) => [{ path, image: false }]
/** As a page now gone left it: the second of two messages of the same words, being changed. */
const left = (id: string) => stored.set(KEY, JSON.stringify({ [id]: { text: 'recheck', was: 'check', files: ['B'], page: 'gone' } }))
const queue = (id: string) => ({ [id]: { messages: ['A', 'B'].map((path) => ({ text: 'check', vendor: 'claude', attachments: files(path) })) } })

test('a change is kept while another look at what is left is still under way', async () => {
  left('s_a')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  setQueueKeeper({
    keep: () => {},
    take: async (_ids: string[], anew: boolean) => {
      if (!anew) return {}
      await held
      return queue('s_a')
    },
  } as never)
  const first = takeLeftQueues([])
  await takeLeftQueues(['s_a'])
  answer()
  await first
  assert.deepEqual(taken.splice(0), ['recheck'])
  assert.deepEqual(heldOf('s_a').map((m) => m.attachments![0]!.path), ['A'])
})

test('and while a look that is still under way may bring the message it is of', async () => {
  left('s_c')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  setQueueKeeper({
    keep: () => {},
    take: async (_ids: string[], anew: boolean) => {
      if (!anew) return { s_c: { messages: [{ text: 'later', vendor: 'claude' }] } }
      await held
      return queue('s_c')
    },
  } as never)
  const first = takeLeftQueues([])
  await takeLeftQueues(['s_c'])
  answer()
  await first
  assert.deepEqual(taken.splice(0), ['recheck'])
  assert.deepEqual(heldOf('s_c').map((m) => m.text), ['check', 'later'])
})

test('a change another window keeps while the queue is being taken is left to it', async () => {
  stored.clear()
  setQueueKeeper({
    keep: () => {},
    take: async () => {
      left('s_d')
      return queue('s_d')
    },
  } as never)
  await takeLeftQueues(['s_d'])
  assert.deepEqual(taken, [])
  assert.ok(stored.get(KEY)!.includes('recheck'))
  stored.clear()
})

test('a change whose queue no look finds is let go once they are all over', async () => {
  left('s_b')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  setQueueKeeper({ keep: () => {}, take: async (_ids: string[], anew: boolean) => (anew && (await held), {}) } as never)
  const first = takeLeftQueues([])
  await takeLeftQueues(['s_b'])
  assert.ok(stored.get(KEY)!.includes('recheck'))
  answer()
  await first
  assert.equal(stored.get(KEY), '{}')
  assert.deepEqual(taken, [])
})

test('a change a closed window left is taken up once another window drops its own', async () => {
  stored.clear()
  taken.splice(0)
  const page = 'oyakata.page.open'
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async () => {}, query: async () => ({ held: [{ name: page }] }) } } })
  let told = (_e: { key: string }) => {}
  globalThis.addEventListener = ((_type: string, on: typeof told) => void (told = on)) as never
  const closed = { text: 'closed', was: 'check', files: ['A'], page: 'gone' }
  stored.set(KEY, JSON.stringify({ 's_e\ngone': closed, 's_e\nopen': { text: 'open', was: 'check', files: ['B'], page: 'open' } }))
  setQueueKeeper({ keep: () => {}, take: async (ids: string[]) => (ids.includes('s_e') ? queue('s_e') : {}) } as never)
  await takeLeftQueues(['s_e'])
  assert.deepEqual(taken, [])
  // Canceled in the window still open, which is told to this one.
  stored.set(KEY, JSON.stringify({ 's_e\ngone': closed }))
  told({ key: KEY })
  await new Promise((done) => setTimeout(done, 100))
  assert.deepEqual(taken.splice(0), ['closed'])
})
