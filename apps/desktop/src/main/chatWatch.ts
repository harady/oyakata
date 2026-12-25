// Follows a vendor's conversation file for the chat view (a window's page, or a phone), through the
// chat worker (chatWorker.ts): the file is read and parsed there, and only what it found is passed
// on from here. A long conversation, read and parsed here, held up the main process (seven tenths
// of a second at a time for one of 150 MB), and with it every window: on Windows one could not even
// be moved. What finds and reads the files is in chatRead.ts.
//
// A conversation on another machine is read there, by the same worker (see farChat.ts): each machine
// has its own reader here, which speaks to the worker there while that machine is reached.

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { isValidVendorSessionId, parsePlace, type AgentInfo, type ChatEntry } from '@oyakata/core'
import { chatImageFolder, setFetchFarImage } from './chatImages'
import { farChatLink, type ChatLink, type ChatLinkEvents } from './farChat'
import { carriedOn, machineName, machineOfConversation, onCarried, type Machine } from './farConversations'
import type { FarProgram } from './farParts'
import type { ChatFound, ChatPart } from '../shared/api'
import type { ChatOutline } from '../shared/chatOutline'
import { readCodexInfo, setCarriedRecords, type ChatVendor, type FromEnd } from './chatRead'
import type { ChatSearchArea } from './chatSearch'
import { conversationMarkdown, type ExportPart } from './chatExport'
import type { TurnLines } from './chatGlimpse'
import type { ChatWorkerMessage, ChatWorkerRequest } from './chatWorker'
import type { CodexOver } from './codexHandOver'
import { StartsOverAndOver } from './startsOverAndOver'
import { accountHomes, onAccountHomes } from './vendorHome'
import { workerRest } from './workerRest'

export { conversationFile, readClaudeCompacted, readCodexInfo, type ChatVendor } from './chatRead'

/** `before`: the reading started there, from the end of a long file; what comes before is read with readOlder. */
type Send = (entries: ChatEntry[], reset: boolean, at: number, caughtUp: boolean, before?: number) => void

interface Watch {
  /** The reader of the machine its conversation is on. */
  reader: ChatReader
  /** The worker told to follow it: one started since is told anew. */
  link?: ChatLink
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
  /** Its first read waits (see RESTART_WAIT_MS). */
  waits?: boolean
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

/** How long an answer of the worker is waited for: one stuck (not stopped) leaves its asker no answer. */
const ASK_WAIT_MS = 30_000
/**
 * With no chat followed and nothing asked for this long, the worker is stopped, and its memory
 * given back (a window hidden to its icon follows none); it starts again when a chat is shown.
 */
const REST_MS = 60_000

let nextId = 0

/** Starts the worker on another machine; null while that machine is not reached. Given by what reaches machines. */
export type StartFarWorker = (machine: Machine) => FarProgram | null
let startFarWorker: StartFarWorker = () => null
export function setStartFarWorker(start: StartFarWorker): void {
  startFarWorker = start
}

/** The worker on this computer. */
function hereLink(on: ChatLinkEvents): ChatLink {
  const worker = new Worker(join(__dirname, 'chat-worker.js'))
  let over = false
  const stopped = (why: string): void => {
    if (over) return
    over = true
    on.stopped(why)
  }
  worker.on('error', (err) => stopped(err instanceof Error ? err.message : String(err)))
  worker.on('exit', (code) => stopped(`exit code ${code}`))
  worker.on('message', (m: ChatWorkerMessage) => over || on.message(m))
  // It must not keep the app alive after quit.
  worker.unref()
  const images = chatImageFolder()
  if (images) worker.postMessage({ kind: 'images', folder: images } satisfies ChatWorkerRequest)
  worker.postMessage({ kind: 'homes', homes: accountHomes() } satisfies ChatWorkerRequest)
  return {
    post: (request) => worker.postMessage(request),
    stop: () => {
      over = true
      void worker.terminate()
    },
  }
}

/** One machine's worker, and what is asked of it: started when a chat needs it, and again when it stops. */
class ChatReader {
  /** Null: this computer. */
  readonly machine: Machine | null
  private link: ChatLink | null = null
  private readonly asked = new Map<number, (result: unknown) => void>()
  /** The worker stopped this many times in a row without passing anything on. */
  private failures = 0
  /** Set while it rests after that (see workerRest): not started till then. */
  private resting: ReturnType<typeof setTimeout> | undefined
  private restTimer: ReturnType<typeof setTimeout> | null = null

  constructor(machine: Machine | null) {
    this.machine = machine
  }

  /** How the log names it: without the machine's name, which may be a person's. */
  private get label(): string {
    return this.machine ? `The chat worker on another machine (${this.machine.kind})` : 'The chat worker'
  }

  private watching(): [string, Watch][] {
    return [...watches].filter(([, w]) => w.reader === this)
  }

  /** Something the worker did ended: stops it a while later should it have nothing left to do. */
  restWhenIdle(): void {
    if (this.restTimer) clearTimeout(this.restTimer)
    this.restTimer = null
    const idle = (): boolean => !!this.link && !this.asked.size && !this.watching().length
    if (!idle()) return
    this.restTimer = setTimeout(() => {
      this.restTimer = null
      if (!idle()) return
      this.link!.stop()
      this.link = null
    }, REST_MS)
    this.restTimer.unref()
  }

  /** The worker, started when it is not running; null while it rests, or its machine is not reached. */
  private worker(): ChatLink | null {
    if (this.link) return this.link
    if (this.resting) return null
    const on: ChatLinkEvents = { message: (m) => this.received(m), stopped: (why) => this.stopped(why) }
    if (this.machine) {
      const program = startFarWorker(this.machine)
      this.link = program && farChatLink(program, this.machine, on)
    } else this.link = hereLink(on)
    const records = carriedOn(this.machine)
    if (Object.keys(records).length) this.note({ kind: 'carried', records })
    // Whatever it was started for, what was being followed goes on in it from where it got to.
    if (this.link) this.followAll()
    return this.link
  }

  private stopped(why: string): void {
    this.link = null
    this.failures++
    const rest = workerRest(this.failures)
    console.warn(`${this.label} stopped (${why})${rest ? `; it is started again in ${rest / 60_000} min` : ''}`)
    for (const answer of this.asked.values()) answer(null)
    this.asked.clear()
    if (rest) {
      this.resting = setTimeout(() => {
        this.resting = undefined
        this.followAll()
      }, rest)
      this.resting.unref()
    } else if (this.watching().length) setTimeout(() => this.followAll(), 1000)
  }

  private received(m: ChatWorkerMessage): void {
    this.failures = 0
    if (m.kind === 'reply') {
      this.asked.get(m.id)?.(m.result)
      this.asked.delete(m.id)
      this.restWhenIdle()
      return
    }
    const w = watches.get(m.key)
    if (!w || w.gen !== m.gen || w.reader !== this) return
    w.at = m.at
    try {
      w.send(m.entries, m.reset, m.at, m.caughtUp, m.before)
    } finally {
      this.note({ kind: 'taken', key: m.key, gen: m.gen })
    }
  }

  /** Tells the worker only if it runs: one started later is told all it needs then. */
  note(request: ChatWorkerRequest): void {
    this.link?.post(request)
  }

  /** Has the worker follow a chat, started for it if need be: once, however often it is called. */
  follow(key: string, w: Watch): void {
    const link = this.worker()
    if (!link || w.link === link) return
    w.link = link
    w.folderTold = w.folder?.()
    link.post({ kind: 'watch', key, gen: w.gen, vendor: w.vendor, vendorSessionId: w.vendorSessionId, from: w.at, folder: pathOn(w.folderTold), fromEnd: w.fromEnd })
  }

  private followAll(): void {
    for (const [key, w] of this.watching()) if (!w.waits) this.follow(key, w)
  }

  /** Its machine is reached (again): what could not be read meanwhile is read on. */
  reached(): void {
    this.failures = 0
    clearTimeout(this.resting)
    this.resting = undefined
    this.followAll()
  }

  /** Asks the worker; `none` when it cannot answer, or does not in time. */
  ask<T>(request: (id: number) => ChatWorkerRequest, none: T): Promise<T> {
    const id = ++nextId
    const current = this.worker()
    if (!current) return Promise.resolve(none)
    return new Promise((resolve) => {
      const late = setTimeout(() => {
        this.asked.delete(id)
        console.warn(`${this.label} did not answer in ${ASK_WAIT_MS / 1000} s (${request(id).kind})`)
        resolve(none)
        this.restWhenIdle()
      }, ASK_WAIT_MS)
      this.asked.set(id, (result) => {
        clearTimeout(late)
        resolve((result as T | null) ?? none)
      })
      current.post(request(id))
    })
  }
}

const here = new ChatReader(null)
/** The readers of other machines, by machineName. */
const far = new Map<string, ChatReader>()

function readerOn(machine: Machine | null): ChatReader {
  if (!machine) return here
  const name = machineName(machine)
  const reader = far.get(name) ?? new ChatReader(machine)
  far.set(name, reader)
  return reader
}

/** The reader of the machine a conversation is on: that of a chat following it, which can know before the state does. */
function readerOf(vendorSessionId: string, folder?: string): ChatReader {
  const followed = folder ? undefined : [...watches.values()].find((w) => w.vendorSessionId === vendorSessionId)
  return followed?.reader ?? readerOn(machineOfConversation(vendorSessionId, folder))
}

/** A folder's path on the machine it is on. */
const pathOn = (folder: string | undefined): string | undefined => (folder ? parsePlace(folder)?.path : undefined)

/** Another machine is reached, for the first time or again (see setStartFarWorker). */
export function chatMachineReached(machine: Machine): void {
  far.get(machineName(machine))?.reached()
}

onAccountHomes(() => here.note({ kind: 'homes', homes: accountHomes() }))
onCarried(() => {
  // This process looks for conversations of this computer too.
  setCarriedRecords(carriedOn(null))
  for (const reader of [here, ...far.values()]) reader.note({ kind: 'carried', records: carriedOn(reader.machine) })
})
// Only of a machine whose chats were read since the app started: an address names no other.
setFetchFarImage((machine, address) => far.get(machine)?.ask<string | null>((id) => ({ kind: 'image', id, address }), null) ?? Promise.resolve(null))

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
  const w: Watch = { reader: readerOf(vendorSessionId, folder?.()), gen: ++gens, vendor, vendorSessionId, send, at: Number.isSafeInteger(from) && from > 0 ? from : 0, folder, fromEnd }
  watches.set(key, w)
  if (!restarts.note(key, label, RESTART_WAIT_MS)) w.reader.follow(key, w)
  else {
    w.waits = true
    setTimeout(() => {
      w.waits = false
      if (watches.get(key) === w) w.reader.follow(key, w)
    }, RESTART_WAIT_MS)
  }
  return true
}

export function unwatchChat(key: string): void {
  const w = watches.get(key)
  if (!w) return
  watches.delete(key)
  w.reader.note({ kind: 'unwatch', key })
  w.reader.restWhenIdle()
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
 * at once (see readNew in chatRead.ts). A folder on another machine: it is read there from now on.
 */
export function refreshChatFolders(): void {
  for (const [key, w] of watches) {
    const folder = w.folder?.()
    if (!folder || folder === w.folderTold) continue
    const reader = readerOf(w.vendorSessionId, folder)
    if (reader !== w.reader) {
      w.reader.note({ kind: 'unwatch', key })
      w.reader.restWhenIdle()
      Object.assign(w, { reader, at: 0 })
      reader.follow(key, w)
      continue
    }
    w.folderTold = folder
    reader.note({ kind: 'folder', key, folder: pathOn(folder) ?? folder })
  }
}

/** What a Codex conversation's record says of its latest turn, read on the machine it is on (see readCodexInfo in chatRead.ts). */
export async function codexInfoOf(vendorSessionId: string): Promise<AgentInfo | null> {
  if (!machineOfConversation(vendorSessionId)) return readCodexInfo(vendorSessionId)
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'info', id, vendorSessionId }), null)
}

/** Some tool calls of a conversation read again in full (see readToolDetail in chatRead.ts). */
export function readToolDetail(vendor: ChatVendor, vendorSessionId: string, toolIds: string[]): Promise<ChatEntry[]> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'detail', id, vendor, vendorSessionId, toolIds }), [] as ChatEntry[])
}

/** The part of a conversation before `before`, for a reader given only its end (see readOlder in chatRead.ts). */
export function readOlderChat(vendor: ChatVendor, vendorSessionId: string, before: number, light = false): Promise<{ entries: ChatEntry[]; from: number }> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'older', id, vendor, vendorSessionId, before, light }), { entries: [] as ChatEntry[], from: 0 })
}

/** Read this conversation from the beginning, one page at a time on the same machine. */
export function exportMarkdown(vendor: ChatVendor, vendorSessionId: string): Promise<string | null> {
  const reader = readerOf(vendorSessionId)
  return conversationMarkdown((from, pending) => reader.ask<ExportPart | null>((id) => ({ kind: 'export', id, vendor, vendorSessionId, from, pending }), null))
}

/** Part of a conversation around `at`, for a reader that goes there (see readPart in chatRead.ts). */
export function readChatPart(vendor: ChatVendor, vendorSessionId: string, at: number): Promise<ChatPart | null> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'part', id, vendor, vendorSessionId, at }), null)
}

/** Part of a conversation from `after`, for a reader that reads on towards its end (see readNewer in chatRead.ts). */
export function readNewerChat(vendor: ChatVendor, vendorSessionId: string, after: number): Promise<ChatPart | null> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'newer', id, vendor, vendorSessionId, after }), null)
}

/**
 * The messages and replies that `query` is in, in parts of a conversation a reader has not read
 * (see chatSearch.ts). `key` names the reader's search: a newer one replaces it, which then gives null.
 */
export function findInChat(key: string, vendor: ChatVendor, vendorSessionId: string, query: string, ranges: ChatSearchArea): Promise<ChatFound | null> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'find', id, key, vendor, vendorSessionId, query, ranges }), null)
}

/** An outline of a conversation, turn by turn, for a reader that has read only part of it (see chatOutline.ts). */
export function outlineChat(vendor: ChatVendor, vendorSessionId: string): Promise<ChatOutline | null> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'outline', id, vendor, vendorSessionId }), null)
}

/** The question and the last reply of some turns of a conversation (see chatGlimpse.ts). */
export function glimpseChat(vendor: ChatVendor, vendorSessionId: string, turns: TurnLines[]): Promise<ChatEntry[][] | null> {
  return readerOf(vendorSessionId).ask((id) => ({ kind: 'glimpse', id, vendor, vendorSessionId, turns }), null)
}

/** Whether Claude Code on `machine` has a record of its own of a conversation carried there (see Session.carried); null when that machine does not say. */
export function claudeWroteOn(machine: Machine, vendorSessionId: string): Promise<boolean | null> {
  return readerOn(machine).ask<boolean | null>((id) => ({ kind: 'wrote', id, vendorSessionId }), null)
}

/** What a Codex conversation on `machine` (null: here) holds of what can be handed over; null when there is none, or that machine does not say. Read by the worker: it can be long. */
export function codexOverOn(machine: Machine | null, vendorSessionId: string, items = false): Promise<CodexOver | null> {
  return readerOn(machine).ask<CodexOver | null>((id) => ({ kind: 'codex-over', id, vendorSessionId, items }), null)
}

/**
 * A whole conversation, read once (for a handoff), and where its file is (see chatRead.ts): not said
 * of one on another machine, as the agent it is handed to may not run there.
 */
export async function readConversation(vendor: ChatVendor, vendorSessionId: string): Promise<{ entries: ChatEntry[]; path: string | null }> {
  const reader = readerOf(vendorSessionId)
  const read = await reader.ask((id) => ({ kind: 'read', id, vendor, vendorSessionId }), { entries: [] as ChatEntry[], path: null as string | null })
  return reader.machine ? { ...read, path: null } : read
}
