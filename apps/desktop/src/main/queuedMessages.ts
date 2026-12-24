// The messages the chats keep until their agent's turn ends (heldMessages.ts in the page), kept here
// too, and in a file, so they do not go with the page: the app restarted, or its window closed or
// folded to its icon. The page they are in hands them over; once it is gone, the page that looks after
// the session next takes them. Only one page has them at a time, so none is sent twice.

import { mkdirSync, renameSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isHere, type ChatAttachment } from '@oyakata/core'
import type { LeftQueue, QueuedMessage, QueuePause } from '../shared/api'
import { isUnread, readJsonKeepingUnreadable, writeWholeSync } from './fileInPlace.ts'

interface Queue {
  /** The page that has `messages`, by its ID. */
  page?: number
  messages: readonly QueuedMessage[]
  /** What a page before it left, not taken yet. */
  left: readonly QueuedMessage[]
  /** Why they wait for the person, as the page that has or had them says. */
  pause?: QueuePause | undefined
}

const queues = new Map<string, Queue>()
let file: string | null = null
let saved = ''
let gone: (pageId: number) => boolean = () => false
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

/** Reads what the app had as it closed. `pageGone`: whether a page is there no more. */
export function startQueuedMessages(at: string, pageGone: typeof gone): void {
  file = at
  gone = pageGone
  queues.clear()
  const raw = readJsonKeepingUnreadable(at)
  for (const [id, saw] of Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})) {
    const { messages, failed } = (saw && typeof saw === 'object' ? saw : {}) as Record<string, unknown>
    const left = parseQueuedMessages(messages)
    if (left.length) queues.set(id, { messages: [], left, pause: failed === true ? 'failed' : 'closed' })
  }
  saved = asSaved()
}

/** Whether a queued message is to go with this file. Where they could not be read, any may be. */
export function queuedFile(path: string): boolean {
  if (file && isUnread(file)) return true
  return [...queues.values()].some((q) => [...q.left, ...q.messages].some((m) => m.attachments?.some((a) => a.path === path)))
}

function asSaved(): string {
  return JSON.stringify(Object.fromEntries([...queues].map(([id, q]) => [id, { messages: [...q.left, ...q.messages], ...(q.pause === 'failed' ? { failed: true } : {}) }])))
}

function save(): void {
  for (const [id, q] of queues) if (!q.messages.length && !q.left.length) queues.delete(id)
  const now = asSaved()
  if (!file || now === saved || isUnread(file)) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeWholeSync(`${file}.tmp`, now, 0o600)
    renameSync(`${file}.tmp`, file)
    saved = now
  } catch (err) {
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
  }
  for (const id of now) removed.delete(id)
  listed = now
  if (any) save()
}

/** Puts what a page that is gone had with what was left before it. */
function leave(q: Queue): void {
  q.left = [...q.left, ...q.messages]
  q.messages = []
  delete q.page
}

/**
 * The messages a page keeps for a session now, all of them. `quitting`: its agent was stopped as the
 * app quits, which the page takes for one that failed, and lets go of the first message that waited for
 * it: that one stays, for the next start.
 */
export function keepQueued(sessionId: string, page: number, messages: readonly QueuedMessage[], pause?: QueuePause, quitting = false): void {
  // The page still tells of one it was the last to have, as its agent ends.
  if (removed.has(sessionId)) return
  const q: Queue = queues.get(sessionId) ?? { messages: [], left: [] }
  if (q.page !== undefined && q.page !== page) {
    // Another page has some: that one hands over its own.
    if (!gone(q.page)) return
    leave(q)
  }
  const first = quitting && !messages.some((m) => m.first) ? q.messages.find((m) => m.first) : undefined
  q.page = page
  q.messages = first ? [first, ...messages] : messages
  // What was left before is not taken yet: why it waits still holds.
  if (!q.left.length) q.pause = pause
  queues.set(sessionId, q)
  save()
}

/** What pages now gone left for these sessions, which this page has from now on. `anew`: the page has just loaded, with none. */
export function takeQueued(sessionIds: readonly string[], page: number, anew: boolean): Record<string, LeftQueue> {
  if (anew) for (const q of queues.values()) if (q.page === page) leave(q)
  const taken: Record<string, LeftQueue> = {}
  for (const id of new Set(sessionIds)) {
    const q = queues.get(id)
    if (!q) continue
    if (q.page !== undefined && q.page !== page) {
      if (!gone(q.page)) continue
      leave(q)
    }
    if (!q.left.length) continue
    taken[id] = { messages: q.left, ...(q.pause ? { pause: q.pause } : {}) }
    queues.set(id, { page, messages: [...q.left, ...q.messages], left: [], pause: q.pause })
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
