// Follows a vendor's conversation file for the chat view (a window's page, or a phone), through the
// chat worker (chatWorker.ts): the file is read and parsed there, and only what it found is passed
// on from here. A long conversation, read and parsed here, held up the main process (seven tenths
// of a second at a time for one of 150 MB), and with it every window: on Windows one could not even
// be moved. What finds and reads the files is in chatRead.ts.

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { isValidVendorSessionId, type ChatEntry } from '@oyakata/core'
import { chatImageFolder } from './chatImages'
import type { ChatFound, ChatPart } from '../shared/api'
import type { ChatOutline } from '../shared/chatOutline'
import type { ChatVendor, FromEnd } from './chatRead'
import type { ChatRange } from './chatSearch'
import type { TurnLines } from './chatGlimpse'
import type { ChatWorkerMessage, ChatWorkerRequest } from './chatWorker'
import { StartsOverAndOver } from './startsOverAndOver'
import { accountHomes, onAccountHomes } from './vendorHome'

export { conversationFile, readClaudeCompacted, readCodexInfo, type ChatVendor } from './chatRead'

/** `before`: the reading started there, from the end of a long file; what comes before is read with readOlder. */
type Send = (entries: ChatEntry[], reset: boolean, at: number, caughtUp: boolean, before?: number) => void

interface Watch {
  /** Which following of the reader the worker's pieces are for: one let go of is not passed on. */
  gen: number
  vendor: ChatVendor
  vendorSessionId: string
  send: Send
  /** Where the reading has got to, so it goes on from there should the worker start again. */
  at: number
  /** The session's folder, when known: where Claude Code will write its conversation. */
  folder?: () => string | undefined
  folderTold?: string
  /** Read from the start, a long file is read from its end (see readNew in chatRead.ts). */
  fromEnd: FromEnd
}

const watches = new Map<string, Watch>()
let gens = 0

/**
 * A reader starting to follow a conversation over and over (see StartsOverAndOver): its first read
 * waits this long, and is not done if the reader lets go of it meanwhile, as such a page does.
 */
const RESTART_WAIT_MS = 1000
const restarts = new StartsOverAndOver((line) => console.warn(line))

let worker: Worker | null = null
let nextId = 0
const asked = new Map<number, (result: unknown) => void>()
/** The worker stopped this many times in a row without passing anything on: not started again past a few. */
let failures = 0
const FAILURES_MAX = 5

/**
 * With no chat followed and nothing asked for this long, the worker is stopped, and its memory
 * given back (a window hidden to its icon follows none); it starts again when a chat is shown.
 */
const REST_MS = 60_000
let restTimer: ReturnType<typeof setTimeout> | null = null

/** Something the worker did ended: stops it a while later should it have nothing left to do. */
function restWhenIdle(): void {
  if (restTimer) clearTimeout(restTimer)
  restTimer = null
  if (!worker || watches.size || asked.size) return
  restTimer = setTimeout(() => {
    restTimer = null
    const current = worker
    if (!current || watches.size || asked.size) return
    // Let go of first, so its stopping is not taken for a failure.
    worker = null
    void current.terminate()
  }, REST_MS)
  restTimer.unref()
}

function tell(request: ChatWorkerRequest): void {
  chatWorker()?.postMessage(request)
}

function follow(key: string, w: Watch): void {
  w.folderTold = w.folder?.()
  tell({ kind: 'watch', key, gen: w.gen, vendor: w.vendor, vendorSessionId: w.vendorSessionId, from: w.at, folder: w.folderTold, fromEnd: w.fromEnd })
}

function received(m: ChatWorkerMessage): void {
  failures = 0
  if (m.kind === 'reply') {
    asked.get(m.id)?.(m.result)
    asked.delete(m.id)
    restWhenIdle()
    return
  }
  const w = watches.get(m.key)
  if (!w || w.gen !== m.gen) return
  w.at = m.at
  try {
    w.send(m.entries, m.reset, m.at, m.caughtUp, m.before)
  } finally {
    tell({ kind: 'taken', key: m.key, gen: m.gen })
  }
}

function chatWorker(): Worker | null {
  if (worker) return worker
  if (failures >= FAILURES_MAX) return null
  const current = new Worker(join(__dirname, 'chat-worker.js'))
  const stopped = (why: string) => {
    if (worker !== current) return
    worker = null
    failures++
    console.warn(`The chat worker stopped (${why})${failures >= FAILURES_MAX ? '; chats are not read until the app starts again' : ''}`)
    for (const answer of asked.values()) answer(null)
    asked.clear()
    // What was being followed goes on from where it got to, in a worker started again.
    if (failures < FAILURES_MAX && watches.size) {
      setTimeout(() => {
        for (const [key, w] of watches) follow(key, w)
      }, 1000)
    }
  }
  current.on('error', (err) => stopped(err instanceof Error ? err.message : String(err)))
  current.on('exit', (code) => stopped(`exit code ${code}`))
  current.on('message', received)
  // It must not keep the app alive after quit.
  current.unref()
  worker = current
  const images = chatImageFolder()
  if (images) current.postMessage({ kind: 'images', folder: images } satisfies ChatWorkerRequest)
  current.postMessage({ kind: 'homes', homes: accountHomes() } satisfies ChatWorkerRequest)
  return current
}
onAccountHomes(() => worker?.postMessage({ kind: 'homes', homes: accountHomes() } satisfies ChatWorkerRequest))

/** How long an answer of the worker is waited for: one stuck (not stopped) leaves its asker no answer. */
const ASK_WAIT_MS = 30_000

/** Asks the worker; `none` when it cannot answer, or does not in time. */
function ask<T>(request: (id: number) => ChatWorkerRequest, none: T): Promise<T> {
  const id = ++nextId
  const current = chatWorker()
  if (!current) return Promise.resolve(none)
  return new Promise((resolve) => {
    const late = setTimeout(() => {
      asked.delete(id)
      console.warn(`The chat worker did not answer in ${ASK_WAIT_MS / 1000} s (${request(id).kind})`)
      resolve(none)
      restWhenIdle()
    }, ASK_WAIT_MS)
    asked.set(id, (result) => {
      clearTimeout(late)
      resolve((result as T | null) ?? none)
    })
    current.postMessage(request(id))
  })
}

/**
 * Starts following a session's conversation for one reader (`key`: a window's page, or a phone,
 * with the session) and sends what is read through `send`, with where the reading has got to (the
 * end of the last whole line). Each reader follows on its own, from where it got to.
 * The first send holds everything so far, or, given where an earlier reading
 * stopped (`from`, for a chat shown again), what came after it: a file that is
 * shorter than that now is read again from its start. A long file is read a piece at a time,
 * one piece after another (each sent as it is read), and `caughtUp` says when the end is reached.
 * A reader that can read what comes before (readOlder) is given only the end of a long file
 * (`fromEnd`; 'light': as much as a phone is given, its calls kept short), and told where it starts.
 */
export function watchChat(
  key: string,
  vendor: ChatVendor,
  vendorSessionId: string,
  send: Send,
  from = 0,
  folder?: () => string | undefined,
  /** How the log names the session, should the reader start over and over (see RESTART_WAIT_MS). */
  label: () => string = () => 'a session',
  fromEnd: FromEnd = false,
): boolean {
  unwatchChat(key)
  if (!isValidVendorSessionId(vendorSessionId)) return false
  const w: Watch = { gen: ++gens, vendor, vendorSessionId, send, at: Number.isSafeInteger(from) && from > 0 ? from : 0, folder, fromEnd }
  watches.set(key, w)
  if (!restarts.note(key, label, RESTART_WAIT_MS)) follow(key, w)
  else setTimeout(() => watches.get(key) === w && follow(key, w), RESTART_WAIT_MS)
  return true
}

export function unwatchChat(key: string): void {
  if (!watches.delete(key)) return
  worker?.postMessage({ kind: 'unwatch', key } satisfies ChatWorkerRequest)
  restWhenIdle()
}

/** Stops every reader's following that `gone` says has gone (a window closed, a phone away). */
export function unwatchChatsOf(gone: (key: string) => boolean): void {
  for (const key of [...watches.keys()]) if (gone(key)) unwatchChat(key)
}

export function unwatchAllChats(): void {
  for (const key of [...watches.keys()]) unwatchChat(key)
}

/**
 * A session's folder became known (it started): the conversation it will write is looked for there
 * at once (see readNew in chatRead.ts).
 */
export function refreshChatFolders(): void {
  for (const [key, w] of watches) {
    const folder = w.folder?.()
    if (!folder || folder === w.folderTold) continue
    w.folderTold = folder
    worker?.postMessage({ kind: 'folder', key, folder } satisfies ChatWorkerRequest)
  }
}

/** Some tool calls of a conversation read again in full (see readToolDetail in chatRead.ts). */
export function readToolDetail(vendor: ChatVendor, vendorSessionId: string, toolIds: string[]): Promise<ChatEntry[]> {
  return ask((id) => ({ kind: 'detail', id, vendor, vendorSessionId, toolIds }), [] as ChatEntry[])
}

/** The part of a conversation before `before`, for a reader given only its end (see readOlder in chatRead.ts). */
export function readOlderChat(vendor: ChatVendor, vendorSessionId: string, before: number, light = false): Promise<{ entries: ChatEntry[]; from: number }> {
  return ask((id) => ({ kind: 'older', id, vendor, vendorSessionId, before, light }), { entries: [] as ChatEntry[], from: 0 })
}

/** Part of a conversation around `at`, for a reader that goes there (see readPart in chatRead.ts). */
export function readChatPart(vendor: ChatVendor, vendorSessionId: string, at: number): Promise<ChatPart | null> {
  return ask((id) => ({ kind: 'part', id, vendor, vendorSessionId, at }), null)
}

/** Part of a conversation from `after`, for a reader that reads on towards its end (see readNewer in chatRead.ts). */
export function readNewerChat(vendor: ChatVendor, vendorSessionId: string, after: number): Promise<ChatPart | null> {
  return ask((id) => ({ kind: 'newer', id, vendor, vendorSessionId, after }), null)
}

/**
 * The messages and replies that `query` is in, in parts of a conversation a reader has not read
 * (see chatSearch.ts). `key` names the reader's search: a newer one replaces it, which then gives null.
 */
export function findInChat(key: string, vendor: ChatVendor, vendorSessionId: string, query: string, ranges: ChatRange[]): Promise<ChatFound | null> {
  return ask((id) => ({ kind: 'find', id, key, vendor, vendorSessionId, query, ranges }), null)
}

/** An outline of a conversation, turn by turn, for a reader that has read only part of it (see chatOutline.ts). */
export function outlineChat(vendor: ChatVendor, vendorSessionId: string): Promise<ChatOutline | null> {
  return ask((id) => ({ kind: 'outline', id, vendor, vendorSessionId }), null)
}

/** The question and the last reply of some turns of a conversation (see chatGlimpse.ts). */
export function glimpseChat(vendor: ChatVendor, vendorSessionId: string, turns: TurnLines[]): Promise<ChatEntry[][] | null> {
  return ask((id) => ({ kind: 'glimpse', id, vendor, vendorSessionId, turns }), null)
}

/** A whole conversation, read once (for a handoff), and where its file is (see chatRead.ts). */
export function readConversation(vendor: ChatVendor, vendorSessionId: string): Promise<{ entries: ChatEntry[]; path: string | null }> {
  return ask((id) => ({ kind: 'read', id, vendor, vendorSessionId }), { entries: [] as ChatEntry[], path: null })
}
