// Messages queued in a chat outlive the page they were typed in: the app restarted, or its window
// closed or folded. The page's queue and the main process's are the real ones, joined as the app joins them.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import type { SessionStatus } from '@oyakata/core'
import { keepQueued, startQueuedMessages, takeQueued } from './main/queuedMessages.ts'

type Page = typeof import('./renderer/src/heldMessages.ts')
const folder = mkdtempSync(join(tmpdir(), 'oyakata-queued-'))
const file = join(folder, 'queued-messages.json')
after(() => rmSync(folder, { recursive: true, force: true }))

const gone = new Set<number>()
let listed: string[] | undefined
const startApp = () => startQueuedMessages(file, (id) => gone.has(id), (id) => listed?.includes(id))
/** What the agents were handed, and how each session is now. */
const sent: string[] = []
const statuses = new Map<string, SessionStatus>()
let pages = 0

/** A window's page, just loaded: a module of its own, with nothing in its memory. */
async function openPage(id = ++pages): Promise<Page & { id: number }> {
  const at = `?page=${Math.random()}`
  const page = (await import(`./renderer/src/heldMessages.ts${at}`)) as Page
  const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
  setChatTerminal({
    statusOf: (s: string) => statuses.get(s) ?? 'not-started',
    sendMessage: async (_s: string, text: string) => { sent.push(text); return true },
  } as never)
  page.setQueueKeeper({ keep: (s, messages, pause) => keepQueued(s, id, messages, pause), take: async (ids, anew) => takeQueued(ids, id, anew) })
  return { ...page, id }
}
const settled = () => new Promise((done) => setTimeout(done, 5))
const texts = (page: Page, id = 'a') => page.heldOf(id).map((m) => m.text)

beforeEach(() => {
  gone.clear()
  statuses.clear()
  sent.length = 0
  listed = ['a', 'b']
  rmSync(file, { force: true })
  startApp()
})

test('after the app was closed with its sessions, the messages are there and wait for the person', async () => {
  const before = await openPage()
  before.holdMessage('a', 'first', 'claude', [{ path: '/copies/plan.png', image: true }])
  before.holdMessage('a', 'second', 'claude')
  gone.add(before.id)
  startApp()
  const page = await openPage()
  await page.takeLeftQueues(['a'])
  assert.deepEqual(page.heldOf('a').map(({ id: _id, ...m }) => m), [{ text: 'first', vendor: 'claude', attachments: [{ path: '/copies/plan.png', image: true }] }, { text: 'second', vendor: 'claude' }])
  assert.equal(page.queuePause('a'), 'closed')
  // Its agent is started again and is at rest: nothing goes unasked.
  page.releaseHeld('a', 'waiting')
  await settled()
  assert.equal(sent.length, 0)
  // It works again (the person wrote, or it was asked to go on): they go as that turn ends, once.
  page.noteWorking('a', true)
  assert.equal(page.queuePause('a'), null)
  page.releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(sent, ['first', 'second'])
  assert.equal(readFileSync(file, 'utf8'), '{}')
})

test('a session that ran on while the app was closed gets them as its turn ends, or at once when it has', async () => {
  const before = await openPage()
  before.holdMessage('a', 'still at work', 'claude')
  before.holdMessage('b', 'done meanwhile', 'codex')
  startApp()
  const page = await openPage()
  // One is found running before what was left is here, one after.
  statuses.set('a', 'working')
  page.queueRanOn('a')
  await page.takeLeftQueues(['a', 'b'])
  assert.equal(page.queuePause('a'), null)
  assert.equal(page.queuePause('b'), 'closed')
  statuses.set('b', 'waiting')
  page.queueRanOn('b')
  await settled()
  assert.deepEqual(sent, ['done meanwhile'])
  page.releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(sent, ['done meanwhile', 'still at work'])
})

test('one only said to run is not handed anything: it may be in its turn still', async () => {
  const before = await openPage()
  before.holdMessage('a', 'next', 'claude')
  startApp()
  const page = await openPage()
  statuses.set('a', 'running')
  await page.takeLeftQueues(['a'])
  page.queueRanOn('a')
  await settled()
  assert.deepEqual([sent.length, texts(page).join()], [0, 'next'])
})

test('a queue paused as the turn failed stays paused, over a restart too, though the session ran on', async () => {
  const before = await openPage()
  before.holdMessage('a', 'after the limit', 'claude')
  before.noteQueueState('a', 'failed')
  startApp()
  const page = await openPage()
  statuses.set('a', 'waiting')
  await page.takeLeftQueues(['a'])
  page.queueRanOn('a')
  await settled()
  assert.equal(page.queuePause('a'), 'failed')
  assert.equal(sent.length, 0)
  // And over its window closed while the app runs on.
  gone.add(page.id)
  const next = await openPage()
  await next.takeLeftQueues(['a'])
  assert.deepEqual([next.queuePause('a'), sent.length, texts(next).join()], ['failed', 0, 'after the limit'])
})

test('one window has them at a time; closed or loaded again, they are the next one\'s', async () => {
  const one = await openPage()
  one.holdMessage('a', 'mine', 'claude')
  const two = await openPage()
  statuses.set('a', 'working')
  await two.takeLeftQueues(['a'])
  assert.equal(two.heldOf('a').length, 0)
  gone.add(one.id)
  // One typed before what was left is taken comes after it.
  two.holdMessage('a', 'typed since', 'claude')
  await two.takeLeftQueues(['a'])
  assert.deepEqual(texts(two), ['mine', 'typed since'])
  // Asked again, it is given nothing twice.
  await two.takeLeftQueues(['a'])
  assert.deepEqual(texts(two), ['mine', 'typed since'])
  const again = await openPage(two.id)
  await again.takeLeftQueues(['a'])
  assert.deepEqual(texts(again), ['mine', 'typed since'])
  assert.equal(again.queuePause('a'), null)
})

test('the page stays while messages wait for a turn to end, not while they wait for the person', async () => {
  const page = await openPage()
  assert.equal(page.anyQueueGoing(), false)
  page.holdMessage('a', 'next', 'claude')
  assert.equal(page.anyQueueGoing(), true)
  page.noteQueueState('a', 'failed')
  assert.equal(page.anyQueueGoing(), false)
})

test('what is cancelled or of a session removed since is not kept, and a damaged file stops nothing', async () => {
  const before = await openPage()
  before.holdMessage('a', 'cancelled', 'claude')
  before.dropHeld('a', before.heldOf('a')[0]!.id)
  before.holdMessage('b', 'removed', 'claude')
  startApp()
  listed = undefined
  const page = await openPage()
  await page.takeLeftQueues([])
  assert.match(readFileSync(file, 'utf8'), /removed/)
  listed = ['a']
  await page.takeLeftQueues(['a'])
  assert.equal(readFileSync(file, 'utf8'), '{}')
  for (const damaged of ['{"a":', '[]', '{"a":7,"b":{"messages":[{"text":"no agent"},null,{"text":" ","vendor":"claude"}]}}']) {
    writeFileSync(file, damaged)
    startApp()
    assert.deepEqual(takeQueued(['a', 'b'], 99, true), {})
  }
})
