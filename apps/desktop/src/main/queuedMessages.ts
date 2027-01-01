// The messages the chats keep until their agent's turn ends (heldMessages.ts in the page), kept here
// too, and in a file, so they do not go with the page: the app restarted, or its window closed or
// folded to its icon. The page they are in hands them over; once it is gone, the page that looks after
// the session next takes them. Each page has only those it was given or took, so none is sent twice;
// two windows showing the same chat each keep their own.
// Those of a Codex chat are handed over by the app itself (codexAppServerSessions.ts): they are kept
// here in the same file, and no page takes them.

import { existsSync, mkdirSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isHere, type ChatAttachment } from '@oyakata/core'
import type { LeftQueue, QueuedMessage, QueuePause } from '../shared/api'
import { isDiskFull, isUnread, readAsSaved, readJsonKeepingUnreadable, writeDone, writeFileInPlaceSync, writeWaits } from './fileInPlace.ts'

/** Messages, and why they wait for the person, as the page that has or had them says. */
interface Held {
  messages: readonly QueuedMessage[]
  pause?: QueuePause | undefined
}

interface Queue {
  /** What each page that has some has, by its ID: each page's own pause, which another page's saving does not change. */
  pages: Map<number, Held>
  /** What a page before it left, not taken yet. */
  left: Held
}

const queues = new Map<string, Queue>()
/** What the Codex chats wait with. `closed`: it waits for the person since the app was closed. */
const codexQueues = new Map<string, { messages: readonly QueuedMessage[]; closed: boolean }>()
/** Begins the file's keys of these, apart from a queue a page keeps for the same session. */
const CODEX = 'codex:'
let file: string | null = null
let saved = ''
let gone: (pageId: number) => boolean = () => false
let shows: (pageId: number, sessionId: string) => boolean = () => true
/** The sessions as the state last listed them, and those removed since. */
let listed: ReadonlySet<string> = new Set()
const removed = new Set<string>()

export function parseQueuedMessages(raw: unknown): QueuedMessage[] {
  return (Array.isArray(raw) ? raw : []).flatMap((x: unknown) => {
    const { text, vendor, attachments, first } = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (typeof text !== 'string' || typeof vendor !== 'string') return []
    const files = (Array.isArray(attachments) ? attachments : []).flatMap((a: unknown): ChatAttachment[] => {
      const { path, image } = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
      return typeof path === 'string' && path ? [{ path, image: image === true }] : []
    })
    return text.trim() || files.length ? [{ text, vendor, ...(files.length ? { attachments: files } : {}), ...(first === true ? { first: true as const } : {}) }] : []
  })
}

/** Reads what the app had as it closed. `pageGone`: whether a page is there no more. `pageShows`: whether a page's window still shows a session. */
export function startQueuedMessages(at: string, pageGone: typeof gone, pageShows: typeof shows = () => true): void {
  file = at
  gone = pageGone
  shows = pageShows
  queues.clear()
  codexQueues.clear()
  const raw = readJsonKeepingUnreadable(at)
  for (const [id, saw] of Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})) {
    const { messages, failed } = (saw && typeof saw === 'object' ? saw : {}) as Record<string, unknown>
    const left = parseQueuedMessages(messages)
    if (left.length && id.startsWith(CODEX)) codexQueues.set(id.slice(CODEX.length), { messages: left, closed: true })
    else if (left.length) queues.set(id, { pages: new Map(), left: { messages: left, pause: failed === true ? 'failed' : 'closed' } })
  }
  saved = asSaved()
}

/** Includes messages saved at shutdown that no page has taken up yet. */
export function hasQueuedMessages(sessionId: string): boolean {
  const q = queues.get(sessionId)
  return !!((file && !readAsSaved(file)) || (q && all(q).length) || codexQueues.get(sessionId)?.messages.length)
}

/** Whether a queued message is to go with this file. Where they could not be read, any may be. */
export function queuedFile(path: string): boolean {
  if (file && isUnread(file)) return true
  return [...[...queues.values()].flatMap(all), ...[...codexQueues.values()].flatMap((q) => q.messages)].some((m) => m.attachments?.some((a) => a.path === path))
}

/** What waits for the session: what was left, then what each page has. */
const all = (q: Queue): QueuedMessage[] => [...q.left.messages, ...[...q.pages.values()].flatMap((p) => p.messages)]
/** Any of them failed: after a restart, they wait as failed. */
const failedAny = (q: Queue): boolean => [q.left, ...q.pages.values()].some((p) => p.messages.length > 0 && p.pause === 'failed')

/** What is put after what came before: it waits for the person if either did. */
const joined = (before: Held, after: Held | undefined): Held => {
  const pause = before.messages.length ? before.pause ?? after?.pause : after?.pause
  return { messages: [...before.messages, ...(after?.messages ?? [])], ...(pause ? { pause } : {}) }
}

function asSaved(): string {
  return JSON.stringify(Object.fromEntries([
    ...[...queues].map(([id, q]) => [id, { messages: all(q), ...(failedAny(q) ? { failed: true } : {}) }]),
    ...[...codexQueues].map(([id, q]) => [CODEX + id, { messages: q.messages }]),
  ]))
}

function save(): void {
  for (const [id, q] of queues) if (!all(q).length) queues.delete(id)
  const now = asSaved()
  if (!file || isUnread(file)) return
  // An edit made while the disk was full may have been undone before the retry.
  if (now === saved) return writeDone(file)
  try {
    mkdirSync(dirname(file), { recursive: true })
    // A backup could bring back messages already sent.
    writeFileInPlaceSync(file, now, { backup: false, mode: 0o600 })
    saved = now
  } catch (err) {
    // Retry the current queue and update the saved copy, even if the folder or rename failed.
    if (isDiskFull(err)) writeWaits(file, save)
    else writeDone(file)
    console.warn('Oyakata could not save the queued messages:', err)
  }
}

/**
 * The sessions the state lists now: what was kept for one removed goes with it. One that was never
 * listed keeps its messages, as the state itself may not have been read.
 */
export function queuedSessionsListed(ids: Iterable<string>): void {
  const now = new Set(ids)
  let any = false
  for (const id of listed) {
    if (now.has(id)) continue
    removed.add(id)
    any = queues.delete(id) || any
    any = codexQueues.delete(id) || any
  }
  for (const id of now) removed.delete(id)
  listed = now
  if (any) save()
}

/** What a Codex chat waits with now, all of it. */
export function keepCodexQueue(sessionId: string, messages: readonly QueuedMessage[], closed: boolean): void {
  if (removed.has(sessionId)) return
  if (messages.length) codexQueues.set(sessionId, { messages, closed })
  else if (!codexQueues.delete(sessionId)) return
  save()
}

/** What a Codex chat waited with as its process ended, or the app was closed; `gone`: the files attached that are there no more. */
export function leftCodexQueue(sessionId: string): { messages: readonly QueuedMessage[]; closed: boolean; gone: string[] } {
  const { messages, closed } = codexQueues.get(sessionId) ?? { messages: [], closed: false }
  const paths = new Set(messages.flatMap((m) => (m.attachments ?? []).map((a) => a.path)))
  return { messages, closed, gone: [...paths].filter((path) => isHere(path) && !existsSync(path)) }
}

/** Puts what a page had with what was left before it. */
function leave(q: Queue, page: number): void {
  q.left = joined(q.left, q.pages.get(page))
  q.pages.delete(page)
}

/** What pages that are gone had is left for the next one to take. */
function leaveGone(q: Queue): void {
  for (const page of [...q.pages.keys()]) if (gone(page)) leave(q, page)
}

/**
 * The messages a page keeps for a session now, all of them. `quitting`: its agent was stopped as the
 * app quits, which the page takes for one that failed, and lets go of the first message that waited for
 * it: that one stays, for the next start.
 */
export function keepQueued(sessionId: string, page: number, messages: readonly QueuedMessage[], pause?: QueuePause, quitting = false): void {
  // The page still tells of one it was the last to have, as its agent ends.
  if (removed.has(sessionId)) return
  const q: Queue = queues.get(sessionId) ?? { pages: new Map(), left: { messages: [] } }
  // Another page's are its own to tell of: they stay as it said, beside this page's.
  leaveGone(q)
  const first = quitting && !messages.some((m) => m.first) ? q.pages.get(page)?.messages.find((m) => m.first) : undefined
  const mine = first ? [first, ...messages] : messages
  // What was left before is not taken yet: why it waits still holds, whatever this page says of its own.
  if (mine.length) q.pages.set(page, { messages: mine, ...(pause ? { pause } : {}) })
  else q.pages.delete(page)
  queues.set(sessionId, q)
  save()
}

/** What pages now gone left for these sessions, which this page has from now on. `anew`: the page has just loaded, with none. */
export function takeQueued(sessionIds: readonly string[], page: number, anew: boolean): Record<string, LeftQueue> {
  const taken: Record<string, LeftQueue> = {}
  // Loaded again, it has its own back, whether or not its window runs the agent: it had nothing else of them.
  // A page says it is new as it loads, before it holds any (terminalLifecycle.ts), so none is given twice.
  // One whose window shows the chat no more (moved to another window) leaves them, for the page that has it.
  if (anew) {
    for (const [id, q] of queues) {
      const own = q.pages.get(page)
      if (!own?.messages.length) continue
      if (shows(page, id)) taken[id] = { messages: own.messages, ...(own.pause ? { pause: own.pause } : {}) }
      else leave(q, page)
    }
  }
  for (const id of new Set(sessionIds)) {
    const q = queues.get(id)
    if (!q) continue
    leaveGone(q)
    if (!q.left.messages.length) continue
    // What was left goes to this page alone: it is taken once.
    taken[id] = joined(q.left, taken[id])
    q.pages.set(page, joined(q.left, q.pages.get(page)))
    q.left = { messages: [] }
  }
  save()
  return taken
}

/** The same, with which of the files attached are there no more. */
export async function takeQueuedWithFiles(sessionIds: readonly string[], page: number, anew: boolean): Promise<Record<string, LeftQueue>> {
  const taken = takeQueued(sessionIds, page, anew)
  for (const queue of Object.values(taken)) {
    const paths = [...new Set(queue.messages.flatMap((m) => (m.attachments ?? []).map((a) => a.path)))].filter(isHere)
    const missing = (await Promise.all(paths.map((p) => access(p).then(() => [], (err) => (err?.code === 'ENOENT' ? [p] : []))))).flat()
    if (missing.length) queue.missing = missing
  }
  return taken
}
