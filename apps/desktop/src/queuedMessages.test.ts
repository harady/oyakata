// Messages queued in a chat outlive the page they were typed in: the app restarted, or its window
// closed or folded. The page's queue and the main process's are the real ones, joined as the app joins them.

import assert from 'node:assert/strict'
import fs, { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import type { SessionStatus } from '@oyakata/core'
import { cleanAttachments, saveAttachment } from './main/attachments.ts'
import { diskIsFull, tryWaiting } from './main/fileInPlace.ts'
import { hasQueuedMessages, keepCodexQueue, keepQueued, queuedFile, queuedSessionsListed, startQueuedMessages, takeQueued, takeQueuedWithFiles } from './main/queuedMessages.ts'

type Page = typeof import('./renderer/src/heldMessages.ts')
const folder = mkdtempSync(join(tmpdir(), 'oyakata-queued-'))
const file = join(folder, 'queued-messages.json')
after(() => rmSync(folder, { recursive: true, force: true }))

const gone = new Set<number>()
/** Whether the app quits, its agents stopped already. */
let quitting = false
/** The chats a window shows no more, as `page:session`. */
const notShown = new Set<string>()
const startApp = () => startQueuedMessages(file, (id) => gone.has(id), (page, id) => !notShown.has(page + ':' + id))
const saved = () => readFileSync(file, 'utf8')
/** What the agents were handed, and how each session is now. */
const sent: string[] = []
const sentFiles: string[][] = []
/** What was in the file as each was handed over. */
const savedAsSent: string[] = []
const statuses = new Map<string, SessionStatus>()
let pages = 0

/** A window's page, just loaded: a module of its own, with nothing in its memory. */
async function openPage(id = ++pages): Promise<Page & { id: number }> {
  const at = `?page=${Math.random()}`
  const page = (await import(`./renderer/src/heldMessages.ts${at}`)) as Page
  const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
  setChatTerminal({
    statusOf: (s: string) => statuses.get(s) ?? 'not-started',
    sendMessage: async (_s: string, text: string, _vendor: string, files: { path: string }[] = []) => { sent.push(text); sentFiles.push(files.map((f) => f.path)); savedAsSent.push(saved()); return true },
  } as never)
  page.setQueueKeeper({ keep: (s, messages, pause) => keepQueued(s, id, messages, pause, quitting), take: (ids, anew) => takeQueuedWithFiles(ids, id, anew) })
  return { ...page, id }
}
const settled = () => new Promise((done) => setTimeout(done, 5))
/** A pasted image's copy, saved this many days ago. */
function copyOf(days: number): string {
  const path = saveAttachment(folder, new Uint8Array([1]), 'image/png')!
  const at = Date.now() / 1000 - days * 24 * 60 * 60
  utimesSync(path, at, at)
  return path
}
const texts = (page: Page, id = 'a') => page.heldOf(id).map((m) => m.text)

beforeEach(() => {
  gone.clear()
  notShown.clear()
  statuses.clear()
  sent.length = savedAsSent.length = sentFiles.length = 0
  queuedSessionsListed(['a', 'b'])
  rmSync(file, { force: true })
  startApp()
})

test('archive sees messages that are still waiting before a window takes them up', async () => {
  const page = await openPage()
  page.holdMessage('a', 'later', 'claude')
  keepCodexQueue('b', [{ text: 'next', vendor: 'codex' }], true)
  startApp()
  assert.equal(hasQueuedMessages('a'), true)
  assert.equal(hasQueuedMessages('b'), true)
  assert.equal(hasQueuedMessages('c'), false)
})

test('after the app was closed with its sessions, the messages are there and wait for the person', async () => {
  const before = await openPage()
  const plan = copyOf(0)
  before.holdMessage('a', 'first', 'claude', [{ path: plan, image: true }])
  before.holdMessage('a', 'second', 'claude')
  gone.add(before.id)
  startApp()
  const page = await openPage()
  await page.takeLeftQueues(['a'])
  assert.deepEqual(page.heldOf('a').map(({ id: _id, ...m }) => m), [{ text: 'first', vendor: 'claude', attachments: [{ path: plan, image: true }] }, { text: 'second', vendor: 'claude' }])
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
  // Each out of the file before it goes, and no sooner: an app that dies right after has it not to send again, nor lost the next.
  assert.deepEqual(savedAsSent.map((s) => (JSON.parse(s).a?.messages ?? []).map((m: { text: string }) => m.text)), [['second'], []])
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

test('a first message left is sent only where its agent ran on, and is given back to the person otherwise', async () => {
  const before = await openPage()
  const message = { text: 'the first words', vendor: 'claude', attachments: [{ path: copyOf(0), image: true }] }
  before.keepFirstMessage('a', message)
  before.keepFirstMessage('b', { text: 'another', vendor: 'codex' })
  before.holdMessage('b', 'queued after it', 'codex')
  gone.add(before.id)
  startApp()
  const page = await openPage()
  const given: unknown[] = []
  page.setFirstTaker((id, m, anew) => given.push([id, m, anew]))
  await page.takeLeftQueues(['a', 'b'])
  // Known a moment after it is taken up.
  page.queueRanOn('b')
  assert.equal(page.queuePause('a'), null)
  assert.deepEqual([texts(page), texts(page, 'b')], [[], ['queued after it']])
  // Still kept, should the app go away before it is given on.
  assert.match(saved(), /the first words/)
  await new Promise((done) => setTimeout(done, 1100))
  assert.deepEqual(given, [['a', { ...message, first: true }, 'closed'], ['b', { text: 'another', vendor: 'codex', first: true }, false]])
  page.keepFirstMessage('a', null)
  page.keepFirstMessage('b', null)
  assert.doesNotMatch(saved(), /first/)
  assert.deepEqual(texts(page, 'b'), ['queued after it'])
})

test('a first message given up as its agent is stopped by the app quitting stays for the next start', async () => {
  startApp()
  const page = await openPage()
  await page.takeLeftQueues(['a'])
  page.keepFirstMessage('a', { text: 'the first', vendor: 'codex' })
  page.holdMessage('a', 'one', 'codex')
  page.holdMessage('a', 'two', 'codex')
  quitting = true
  try {
    page.keepFirstMessage('a', null)
    // What the person cancels meanwhile goes all the same.
    page.dropHeld('a', page.heldOf('a')[0]!.id)
  } finally {
    quitting = false
  }
  const texts = () => (JSON.parse(saved()).a?.messages ?? []).map((m: { text: string }) => m.text)
  assert.deepEqual(texts(), ['the first', 'two'])
  // Given up while the app stays, it goes.
  page.keepFirstMessage('a', { text: 'the first', vendor: 'codex' })
  page.keepFirstMessage('a', null)
  assert.deepEqual(texts(), ['two'])
})

test('a first message whose window alone went goes as it would have, and once', async () => {
  const one = await openPage()
  one.keepFirstMessage('a', { text: 'the first words', vendor: 'claude' })
  const two = await openPage()
  const given: unknown[] = []
  two.setFirstTaker((_id, _m, anew) => given.push(anew))
  await two.takeLeftQueues(['a'])
  assert.equal(given.length, 0)
  gone.add(one.id)
  await two.takeLeftQueues(['a'])
  await two.takeLeftQueues(['a'])
  assert.deepEqual(given, [false])
  two.keepFirstMessage('a', null)
  assert.equal(saved(), '{}')
})

test('messages going one after another: a page gone in between leaves those whose turn had not come, and stays while it can', async () => {
  const one = await openPage()
  const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
  let taken: () => void = () => {}
  setChatTerminal({
    statusOf: () => 'waiting',
    sendMessage: (_s: string, text: string) => { sent.push(text); return new Promise<boolean>((done) => { taken = () => done(true) }) },
  } as never)
  for (const text of ['first', 'second', 'third']) one.holdMessage('a', text, 'claude')
  one.releaseHeld('a', 'waiting')
  await settled()
  const inFile = () => (JSON.parse(saved()).a?.messages ?? []).map((m: { text: string }) => m.text)
  assert.deepEqual([sent, inFile(), one.anyQueueGoing()], [['first'], ['second', 'third'], true])
  taken()
  await settled()
  assert.deepEqual([sent, inFile(), one.anyQueueGoing()], [['first', 'second'], ['third'], true])
  gone.add(one.id)
  const two = await openPage()
  statuses.set('a', 'working')
  await two.takeLeftQueues(['a'])
  assert.deepEqual(texts(two), ['third'])
})

test('what waits for the person since its session was stopped does so still in the window loaded again', async () => {
  const one = await openPage()
  one.keepFirstMessage('a', { text: 'the first words', vendor: 'claude' })
  one.layFirstAside('a')
  one.holdMessage('b', 'for the turn cut off', 'claude')
  one.pauseStopped('b')
  gone.add(one.id)
  const two = await openPage()
  const given: unknown[] = []
  two.setFirstTaker((_id, _m, anew) => given.push(anew))
  await two.takeLeftQueues([])
  // Brought back, and their agents at rest.
  statuses.set('a', 'waiting')
  statuses.set('b', 'waiting')
  await two.takeLeftQueues(['a', 'b'])
  two.releaseHeld('b', 'waiting')
  await settled()
  assert.deepEqual([given, sent, two.queuePause('b'), texts(two, 'b')], [['away'], [], 'stopped', ['for the turn cut off']])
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

test('two windows showing one chat each keep what they queued, over a restart and a window closed', async () => {
  const one = await openPage()
  const two = await openPage()
  one.holdMessage('a', 'from one', 'claude')
  two.holdMessage('a', 'from two', 'claude')
  one.holdMessage('a', 'one again', 'claude')
  assert.deepEqual(JSON.parse(saved()).a.messages.map((m: { text: string }) => m.text), ['from one', 'one again', 'from two'])
  // The second window closed: what it had is the next one's to take, and the first keeps its own.
  gone.add(two.id)
  const three = await openPage()
  await three.takeLeftQueues(['a'])
  assert.deepEqual(texts(three), ['from two'])
  assert.deepEqual(texts(one), ['from one', 'one again'])
  // The app closed and opened: all of them are there, once.
  gone.add(one.id)
  gone.add(three.id)
  startApp()
  const page = await openPage()
  await page.takeLeftQueues(['a'])
  assert.deepEqual(texts(page).sort(), ['from one', 'from two', 'one again'])
  // They go as a turn ends, each once.
  page.noteWorking('a', true)
  page.releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(sent.sort(), ['from one', 'from two', 'one again'])
})

test('a window loaded again has back what it queued, though another window runs the agent', async () => {
  // Each says it is new as it loads, before it holds anything, as the app's pages do.
  const runs = await openPage()
  await runs.takeLeftQueues([])
  const other = await openPage()
  await other.takeLeftQueues([])
  runs.holdMessage('a', 'from the one that runs it', 'claude')
  other.holdMessage('a', 'from the other', 'claude')
  // Loaded again, it asks with no sessions of its own to run.
  const again = await openPage(other.id)
  await again.takeLeftQueues([])
  assert.deepEqual(texts(again), ['from the other'])
  assert.deepEqual(texts(runs), ['from the one that runs it'])
  // The one that runs the agent is given nothing of it.
  await runs.takeLeftQueues(['a'])
  assert.deepEqual(texts(runs), ['from the one that runs it'])
  assert.deepEqual(JSON.parse(saved()).a.messages.map((m: { text: string }) => m.text).sort(), ['from the one that runs it', 'from the other'])
})

test('a queue waiting for the person still does in its window loaded again, whatever another window saves', async () => {
  const before = await openPage()
  before.holdMessage('a', 'from before the restart', 'claude')
  gone.add(before.id)
  startApp()
  const one = await openPage()
  await one.takeLeftQueues([])
  await one.takeLeftQueues(['a'])
  assert.equal(one.queuePause('a'), 'closed')
  // Another window queues one of its own, not waiting for the person.
  const two = await openPage()
  await two.takeLeftQueues([])
  two.holdMessage('a', 'from the other window', 'claude')
  const again = await openPage(one.id)
  await again.takeLeftQueues([])
  assert.deepEqual([texts(again), again.queuePause('a')], [['from before the restart'], 'closed'])
})

test('a window loaded again once its chat has moved to another window leaves what it queued for that one', async () => {
  const one = await openPage()
  await one.takeLeftQueues([])
  one.holdMessage('a', 'queued before the chat moved', 'claude')
  const two = await openPage()
  await two.takeLeftQueues([])
  notShown.add(one.id + ':a')
  const again = await openPage(one.id)
  await again.takeLeftQueues([])
  assert.deepEqual(texts(again), [])
  await two.takeLeftQueues(['a'])
  assert.deepEqual(texts(two), ['queued before the chat moved'])
})

test('the page stays while messages wait for a turn to end, not while they wait for the person', async () => {
  const page = await openPage()
  assert.equal(page.anyQueueGoing(), false)
  page.holdMessage('a', 'next', 'claude')
  assert.equal(page.anyQueueGoing(), true)
  page.noteQueueState('a', 'failed')
  assert.equal(page.anyQueueGoing(), false)
})

test('nothing said stays in the file once it is cancelled, or its session removed', async () => {
  const page = await openPage()
  page.holdMessage('a', 'cancelled', 'claude')
  assert.match(saved(), /cancelled/)
  page.dropHeld('a', page.heldOf('a')[0]!.id)
  assert.equal(saved(), '{}')
  page.holdMessage('b', 'removed', 'claude', [{ path: '/copies/plan.png', image: true }])
  queuedSessionsListed(['a'])
  assert.equal(saved(), '{}')
  // Its page tells of it once more as its agent ends.
  page.noteQueueState('b', 'failed')
  assert.equal(saved(), '{}')
  // Put back, it can have messages again.
  queuedSessionsListed(['a', 'b'])
  page.holdMessage('b', 'again', 'claude')
  assert.match(saved(), /again/)
  // Left by the app before, and its session removed before a window took it.
  startApp()
  queuedSessionsListed([])
  assert.equal(saved(), '{}')
})

test('the copy of a file attached to a queued message stays as long as the message, and no longer', async () => {
  const page = await openPage()
  const [wanted, other] = [copyOf(30), copyOf(30)]
  page.holdMessage('a', 'look at this', 'claude', [{ path: wanted, image: true }])
  gone.add(page.id)
  startApp()
  cleanAttachments(folder, queuedFile)
  assert.deepEqual([existsSync(wanted), existsSync(other)], [true, false])
  const next = await openPage()
  await next.takeLeftQueues(['a'])
  assert.equal(next.queuePause('a'), 'closed')
  await next.sendHeld('a')
  assert.deepEqual(sentFiles, [[wanted]])
  cleanAttachments(folder, queuedFile)
  assert.equal(existsSync(wanted), false)
})

test('a queued message whose file is gone waits for the person, who is told which', async () => {
  const before = await openPage()
  const [there, lost] = [copyOf(0), join(folder, 'gone.png')]
  const image = (path: string) => ({ path, image: true })
  before.holdMessage('a', 'both', 'claude', [image(there), image(lost)])
  before.holdMessage('a', '', 'claude', [image(lost)])
  before.holdMessage('a', 'last', 'claude')
  before.holdMessage('b', 'cancelled', 'claude', [image(lost)])
  before.holdMessage('b', 'the rest', 'claude')
  gone.add(before.id)
  // Even where its window alone went, or its session ran on and works.
  statuses.set('a', 'working')
  const page = await openPage()
  await page.takeLeftQueues(['a', 'b'])
  page.queueRanOn('a')
  assert.deepEqual([page.queuePause('a'), page.queueMissing('a')], ['files', [lost]])
  for (const working of [true, false]) page.noteWorking('a', working)
  page.noteQueueState('a', 'pending')
  page.noteQueueState('a', undefined)
  page.releaseHeld('a', 'waiting')
  await settled()
  assert.equal(sent.length, 0)
  assert.equal(page.queuePause('a'), 'files')
  // Asked to, they go without it.
  await page.sendHeld('a')
  assert.deepEqual([sent, sentFiles], [['both', 'last'], [[there], []]])
  page.noteWorking('a', true)
  assert.equal(page.queuePause('a'), null)
  // The one that lacks it cancelled, the others wait as any after a closing.
  page.dropHeld('b', page.heldOf('b')[0]!.id)
  assert.equal(page.queuePause('b'), 'closed')
  page.noteWorking('b', true)
  page.releaseHeld('b', 'waiting')
  await settled()
  assert.equal(sent.at(-1), 'the rest')
})

test('a window waiting for a file that is gone still does as it takes up the queue of one closed after a failed turn', async () => {
  const runs = await openPage()
  await runs.takeLeftQueues([])
  const other = await openPage()
  await other.takeLeftQueues([])
  const lost = join(folder, 'gone.txt')
  other.holdMessage('a', 'from the other', 'claude', [{ path: lost, image: false }])
  runs.holdMessage('a', 'from the one that runs it', 'claude')
  // The other loaded again: its message waits without its file.
  const again = await openPage(other.id)
  await again.takeLeftQueues([])
  assert.deepEqual([again.queuePause('a'), again.queueMissing('a')], ['files', [lost]])
  // The turn fails, and the window that ran it is closed: this one takes up what it kept.
  statuses.set('a', 'waiting')
  for (const page of [runs, again]) page.noteQueueState('a', 'failed')
  gone.add(runs.id)
  await again.takeLeftQueues(['a'])
  assert.deepEqual([again.queuePause('a'), again.queueMissing('a')], ['files', [lost]])
  // Asked to, they go without it.
  await again.sendHeld('a')
  assert.deepEqual([sent, sentFiles], [['from the one that runs it', 'from the other'], [[], []]])
})

/** Fail just the first save, with no other work running while the file operation is replaced. */
function failOnce(code: 'EBUSY' | 'ENOSPC', change: () => void): void {
  const { renameSync, fsyncSync } = fs
  let failed = false
  const fail = () => {
    failed = true
    throw Object.assign(new Error(code), { code })
  }
  try {
    if (code === 'EBUSY') fs.renameSync = (from, to) => failed ? renameSync(from, to) : fail()
    else fs.fsyncSync = (fd) => failed ? fsyncSync(fd) : fail()
    syncBuiltinESMExports()
    change()
    assert.ok(failed)
  } finally {
    fs.renameSync = renameSync
    fs.fsyncSync = fsyncSync
    syncBuiltinESMExports()
  }
}

test('a momentarily busy file does not lose the last queued message on restart', async () => {
  const page = await openPage()
  failOnce('EBUSY', () => page.holdMessage('a', 'next', 'claude'))
  startApp()
  const next = await openPage()
  await next.takeLeftQueues(['a'])
  assert.deepEqual(texts(next), ['next'])
})

test('a full disk delays saving the queue until there is room, even with no further edits', async () => {
  const page = await openPage()
  page.holdMessage('a', 'one', 'claude')
  failOnce('ENOSPC', () => page.holdMessage('a', 'two', 'claude'))
  assert.equal(diskIsFull(), true)
  tryWaiting()
  assert.equal(diskIsFull(), false)
  startApp()
  const next = await openPage()
  await next.takeLeftQueues(['a'])
  assert.deepEqual(texts(next), ['one', 'two'])
})

test('a cancelled message does not come back when the disk has room again', async () => {
  const page = await openPage()
  page.holdMessage('a', 'keep', 'claude')
  failOnce('ENOSPC', () => page.holdMessage('a', 'cancel', 'claude'))
  page.dropHeld('a', page.heldOf('a')[1]!.id)
  tryWaiting()
  assert.equal(diskIsFull(), false)
  startApp()
  assert.deepEqual(takeQueued(['a'], 99, true).a?.messages.map((m) => m.text), ['keep'])
})

test('a damaged file leaves the chat usable but cannot confirm that the queue is empty', () => {
  for (const damaged of ['{"a":', '[]', '{"a":7,"b":{"messages":[{"text":"no agent"},null,{"text":" ","vendor":"claude"}]}}']) {
    writeFileSync(file, damaged)
    startApp()
    assert.deepEqual(takeQueued(['a', 'b'], 99, true), {})
    assert.equal(hasQueuedMessages('a'), true)
  }
})
