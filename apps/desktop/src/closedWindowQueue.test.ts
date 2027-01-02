// One chat in two windows, each with messages queued: the window that does not look after its terminal
// closed or loaded again. The windows' pages, the main process's queue and its list of who draws what are
// the real ones; only the windows and what they are sent are stand-ins.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { SessionStatus } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'
import { hasQueuedMessages, keepQueued, startQueuedMessages, takeQueuedWithFiles } from './main/queuedMessages.ts'

type Page = typeof import('./renderer/src/heldMessages.ts')
type Window = { pageId: number; owns: string[]; win: { isDestroyed: () => boolean; webContents: { send: (channel: string, ids: string[]) => void } } }
const windows = ((globalThis as { standInWindows?: Map<number, Window> }).standInWindows = new Map<number, Window>())
loadAsBuilt({
  electron: 'export const BrowserWindow = {}, powerMonitor = {}',
  './approvals': 'export function setChatsShown() {}',
  './attention': 'export function seen() {}',
  './away': 'export const AWAY_SECONDS = 20, isAway = () => false',
  './mainContext': 'export const appWindows = globalThis.standInWindows, hiddenWindow = true, openWindows = () => [...appWindows.values()], terminalSizes = new Map(), terminalWindows = new Map(), viewers = new Map()',
})
const { addViewer, dropViewer, ownerOf } = await import('./main/viewers.ts')

// The pages' storage, shared as the windows' is, and what a page is told of another's change to it.
const stored = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } as Storage
const storage = new EventTarget()
Object.assign(globalThis, { addEventListener: storage.addEventListener.bind(storage) })
/** The pages there, by the lock each holds while it changes a queued message. */
const there = new Set<string>()
/** How often the pages asked which are there. */
let asks = 0
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async () => {}, query: async () => (asks++, { held: [...there].map((page) => ({ name: 'oyakata.page.' + page })) }) } } })

const folder = mkdtempSync(join(tmpdir(), 'oyakata-closed-window-'))
after(() => rmSync(folder, { recursive: true, force: true }))
startQueuedMessages(join(folder, 'queued-messages.json'), (id) => !windows.has(id))
const sent: string[] = []
let status: SessionStatus = 'working'
/** What the pages do as they are told which terminals they look after, done before the test goes on. */
const told: Promise<void>[] = []
const settled = async () => {
  while (told.length) await told.shift()
  await new Promise((done) => setImmediate(done))
}

/** A window's page, just loaded, drawing the chat's terminal: told what it looks after, as the app tells it. */
async function openWindow(pageId: number, sessionId = 'a'): Promise<Page> {
  const page = (await import(`./renderer/src/heldMessages.ts?page=${Math.random()}`)) as Page
  const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
  setChatTerminal({ statusOf: () => status, sendMessage: async (_s: string, text: string) => (sent.push(text), true) } as never)
  page.setQueueKeeper({ keep: (s, messages, pause) => keepQueued(s, pageId, messages, pause), take: (ids, anew) => takeQueuedWithFiles(ids, pageId, anew) })
  windows.set(pageId, { pageId, owns: [], win: { isDestroyed: () => false, webContents: { send: (channel, ids) => void (channel === 'pty:owns' && told.push(page.takeLeftQueues(ids))) } } })
  await page.takeLeftQueues([])
  addViewer(sessionId, pageId, false)
  await settled()
  return page
}

test('a window closed with a message queued, not looking after the terminal, leaves it to the one that does, sent once as the turn ends', async () => {
  sent.length = 0
  status = 'working'
  const first = await openWindow(1)
  const second = await openWindow(2)
  assert.equal(ownerOf('a'), 1)
  second.holdMessage('a', 'later', 'claude')
  windows.delete(2)
  dropViewer(2, true)
  await settled()
  assert.deepEqual(first.heldOf('a').map((m) => m.text), ['later'])
  status = 'waiting'
  first.noteWorking('a', false)
  first.releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(sent, ['later'])
  assert.equal(hasQueuedMessages('a'), false)
  // Another terminal taken up later sends nothing again.
  addViewer('b', 1, false)
  await settled()
  assert.deepEqual(sent, ['later'])
  windows.delete(1)
  dropViewer(1, true)
  await settled()
})

test('a window loaded again keeps what it queued, and the one looking after the terminal takes none of it', async () => {
  sent.length = 0
  status = 'working'
  const first = await openWindow(3)
  const second = await openWindow(4)
  second.holdMessage('a', 'mine', 'claude')
  // Loading again, the page draws nothing until it is back; its window stays.
  dropViewer(4)
  await settled()
  assert.deepEqual(first.heldOf('a'), [])
  const again = await openWindow(4)
  assert.deepEqual(again.heldOf('a').map((m) => m.text), ['mine'])
  assert.deepEqual(first.heldOf('a'), [])
  for (const id of [3, 4]) {
    windows.delete(id)
    dropViewer(id, true)
  }
  await settled()
})

test('a window changing its own queued message as another closes gets the closed one\'s queue once the change is over, and both go once', async () => {
  sent.length = 0
  status = 'working'
  const first = await openWindow(5, 'c')
  const second = await openWindow(6, 'c')
  const third = await openWindow(7, 'c')
  first.holdMessage('c', 'from the first', 'claude')
  third.holdMessage('c', 'from the third', 'claude')
  there.add('third')
  stored.set('oyakata.queuedEdits', JSON.stringify({ c: { text: 'changed', was: 'from the third', files: [], page: 'third' } }))
  windows.delete(5)
  dropViewer(5, true)
  await settled()
  assert.equal(ownerOf('c'), 6)
  assert.deepEqual(second.heldOf('c'), [])
  // The third window types on: nothing is looked at again for it.
  const typed = JSON.stringify({ c: { text: 'changed more', was: 'from the third', files: [], page: 'third' } })
  stored.set('oyakata.queuedEdits', typed)
  const asked = asks
  storage.dispatchEvent(Object.assign(new Event('storage'), { key: 'oyakata.queuedEdits', newValue: typed }))
  await new Promise((done) => setTimeout(done, 200))
  assert.equal(asks, asked)
  assert.deepEqual(second.heldOf('c'), [])
  // It saves its change: the others are told its storage changed.
  stored.delete('oyakata.queuedEdits')
  storage.dispatchEvent(Object.assign(new Event('storage'), { key: 'oyakata.queuedEdits', newValue: null }))
  for (let i = 0; i < 40 && !second.heldOf('c').length; i++) await new Promise((done) => setTimeout(done, 25))
  assert.deepEqual(second.heldOf('c').map((m) => m.text), ['from the first'])
  status = 'waiting'
  for (const page of [second, third]) {
    page.noteWorking('c', false)
    page.releaseHeld('c', 'waiting')
  }
  await settled()
  assert.deepEqual([...sent].sort(), ['from the first', 'from the third'])
  assert.equal(hasQueuedMessages('c'), false)
  there.clear()
  for (const id of [6, 7]) {
    windows.delete(id)
    dropViewer(id, true)
  }
  await settled()
})

test('a window that changes its own queued message while it waits for another\'s change gets the closed one\'s queue once its own is over', async () => {
  sent.length = 0
  status = 'working'
  const first = await openWindow(8, 'd')
  const second = await openWindow(9, 'd')
  const third = await openWindow(10, 'd')
  first.holdMessage('d', 'from the first', 'claude')
  third.holdMessage('d', 'from the third', 'claude')
  there.add('third')
  stored.set('oyakata.queuedEdits', JSON.stringify({ d: { text: 'changed', was: 'from the third', files: [], page: 'third' } }))
  windows.delete(8)
  dropViewer(8, true)
  await settled()
  assert.equal(ownerOf('d'), 9)
  await new Promise((done) => setTimeout(done, 2200))
  assert.deepEqual(second.heldOf('d'), [])
  // The second window changes one of its own and leaves the change: the one place kept for the chat is emptied,
  // and no window is told of it (a window is not told of its own storage).
  const over = second.keepWhileChanging('d')
  stored.set('oyakata.queuedEdits', JSON.stringify({ d: { text: 'mine changed', was: 'mine', files: [], page: 'second' } }))
  stored.delete('oyakata.queuedEdits')
  over()
  for (let i = 0; i < 120 && !second.heldOf('d').length; i++) await new Promise((done) => setTimeout(done, 25))
  assert.deepEqual(second.heldOf('d').map((m) => m.text), ['from the first'])
  status = 'waiting'
  for (const page of [second, third]) {
    page.noteWorking('d', false)
    page.releaseHeld('d', 'waiting')
  }
  await settled()
  assert.deepEqual([...sent].sort(), ['from the first', 'from the third'])
  assert.equal(hasQueuedMessages('d'), false)
  there.clear()
  for (const id of [9, 10]) {
    windows.delete(id)
    dropViewer(id, true)
  }
  await settled()
})
