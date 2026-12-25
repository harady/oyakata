// Finding and reading a vendor's conversation file. Done in the chat worker (chatWorker.ts) for the
// chat view and what it asks for, so that reading and parsing a long conversation never holds up
// the main process; the main process itself only finds a file (`conversationFile`) and reads the
// end of one (`readCodexInfo`, `readClaudeCompacted`).
//
// Claude Code writes `<config dir>/projects/<folder>/<session id>.jsonl`;
// Codex writes `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`.
// Both are one JSON object per line, appended as the conversation goes on.
// The file is only read: opened, read from where the last read stopped,
// closed. It is found by its session ID, so the folder-naming rules do not
// matter. It may not exist yet when a session has just started.

import { createReadStream, existsSync, readdirSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { claudeTokensSinceCompaction, claudeWorktreeLine, codexRolloutInfo, isValidVendorSessionId, KEPT_RESULT_CHARS, parseClaudeTranscriptLine, parseCodexRolloutLine, shedEntryDetail, type AgentInfo, type ChatEntry } from '@oyakata/core'
import type { ChatPart } from '../shared/api'
import { withImageAddresses } from './chatImages.ts'
import { ConversationParts } from './conversationParts.ts'
import { exportLine, type ExportPart } from './chatExport.ts'
import { homesOfConversation } from './vendorHome.ts'

export type ChatVendor = 'claude' | 'codex'

/** Read at most this much at once, so a huge file is shown in steps. */
const CHUNK = 4 * 1024 * 1024
/** How often a file that does not exist yet is looked for. */
const LOOK_MS = 2000
/**
 * A reader that asks for it (`fromEnd`) is given only this much of the end of a longer
 * conversation at first, and what comes before it a piece of this size at a time when it asks
 * (readOlder). Conversations of more than a gigabyte took the chat seconds to show and hundreds of
 * megabytes to keep, mostly turns nobody scrolls back to.
 */
export const END_BYTES = 8 * 1024 * 1024
/**
 * A phone is given the end by what it is sent, not by how much of the file that is: eight
 * megabytes of a file full of screenshots are a few lines of talk, and of one full of talk eight
 * megabytes. From the end back, until this many characters are to be sent (a message too long for
 * it alone is still sent) ...
 */
export const LIGHT_SENT = 256 * 1024
/** ... or as much of the file as a window is given has been read and holds enough said to fill a phone's screen ... */
const LIGHT_SAID = 20
/** ... or this much of the file has been read. */
const LIGHT_READ_MOST = 32 * 1024 * 1024
/** How much of the file is looked at at once for where a phone's part starts. */
const LIGHT_LOOK = 1024 * 1024
/** How a reader is given a long conversation: whole, from its end, or from its end as a phone is (see LIGHT_SENT). */
export type FromEnd = boolean | 'light'
/** How far past an older piece the results of the calls in it are looked for. */
const RESULTS_AHEAD = 8 * 1024 * 1024
/** How much of a file is searched at once, from its end back, for calls read again. */
const SEARCH_BYTES = 16 * 1024 * 1024
/** How much is read at a time when looking for where a line starts. */
const LOOK_BYTES = 64 * 1024

/** How far a conversation's file has been read, for one reader. */
export interface Reading {
  vendor: ChatVendor
  vendorSessionId: string
  path: string | null
  /** When the file was last looked for, so a missing file is not searched for on every poll. */
  lookedAt: number
  offset: number
  /** The end of the last read when it stopped in the middle of a line, as bytes (a character may be cut). */
  partial: Buffer
  /** The session's folder, when known: where Claude Code will write its conversation. */
  folder?: string
  /** Read from the start, a long file is read from its last END_BYTES only (see readNew's `before`), or a phone's part of it. */
  fromEnd?: FromEnd
  /** Where its own file started when last read (see conversationParts.ts): elsewhere, the places read to are not what they were. */
  ownStart?: number
}

export function newReading(vendor: ChatVendor, vendorSessionId: string, from: number, folder?: string, fromEnd: FromEnd = false): Reading {
  return { vendor, vendorSessionId, path: null, lookedAt: 0, offset: Number.isSafeInteger(from) && from > 0 ? from : 0, partial: Buffer.alloc(0), folder, fromEnd }
}

/** Where the reading has got to: the end of the last whole line. */
export const readingAt = (r: Reading): number => r.offset - r.partial.length

/**
 * Where Claude Code keeps the conversations of a folder: under its projects, the folder's path
 * with every character other than a letter or a digit made a dash.
 */
function claudeProjectFiles(cwd: string, vendorSessionId: string): string[] {
  return homesOfConversation('claude', vendorSessionId).map((home) => join(home, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${vendorSessionId}.jsonl`))
}

/** The files conversations were carried to this machine in, by ID (see Session.carried in core). */
let carriedRecords: Readonly<Record<string, string>> = {}
export function setCarriedRecords(records: typeof carriedRecords): void {
  carriedRecords = records
}

/** The file a conversation was carried in, while Claude Code has none of its own of it. */
function carriedRecord(vendorSessionId: string): string | null {
  const path = Object.hasOwn(carriedRecords, vendorSessionId) ? carriedRecords[vendorSessionId]! : null
  return path && existsSync(path) ? path : null
}

/** Whether Claude Code has a record of its own of a conversation. */
export const claudeWrote = (vendorSessionId: string): boolean => findClaudeTranscript(vendorSessionId) !== null

function findClaudeTranscript(vendorSessionId: string): string | null {
  for (const home of homesOfConversation('claude', vendorSessionId)) {
    const projects = join(home, 'projects')
    let folders: string[]
    try {
      folders = readdirSync(projects)
    } catch {
      continue
    }
    for (const folder of folders) {
      const path = join(projects, folder, `${vendorSessionId}.jsonl`)
      if (existsSync(path)) return path
    }
  }
  return null
}

/** Whether Claude is in a worktree it entered by itself, as its conversation file says (see claudeWorktreeLine). */
export async function claudeInOwnWorktree(vendorSessionId: string): Promise<boolean> {
  const path = findClaudeTranscript(vendorSessionId)
  if (!path) return false
  let inside = false
  for await (const line of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) inside = claudeWorktreeLine(line) ?? inside
  return inside
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort().reverse()
  } catch {
    return []
  }
}

function findCodexRollout(vendorSessionId: string): string | null {
  for (const home of homesOfConversation('codex', vendorSessionId)) {
    const found = findCodexRolloutIn(join(home, 'sessions'), vendorSessionId)
    if (found) return found
  }
  return null
}

function findCodexRolloutIn(root: string, vendorSessionId: string): string | null {
  const suffix = `-${vendorSessionId}.jsonl`
  // Newest day first: a session being watched is usually recent.
  for (const year of list(root))
    for (const month of list(join(root, year)))
      for (const day of list(join(root, year, month))) {
        const dir = join(root, year, month, day)
        const name = list(dir).find((n) => n.startsWith('rollout-') && n.endsWith(suffix))
        if (name) return join(dir, name)
      }
  return null
}

/** The file a Codex copy goes on from (see conversationParts.ts), which can have been archived since. */
function findCodexBase(id: string): string | null {
  const found = findCodexRollout(id)
  if (found) return found
  for (const home of homesOfConversation('codex', id)) {
    const archived = join(home, 'archived_sessions')
    const name = list(archived).find((n) => n.startsWith('rollout-') && n.endsWith(`-${id}.jsonl`))
    if (name) return join(archived, name)
  }
  return null
}

/** Opens a conversation's file, with what it goes on from; throws when it cannot be opened. */
export function openConversation(vendor: ChatVendor, path: string): ConversationParts {
  if (vendor === 'codex') return new ConversationParts(path, findCodexBase)
  const carried = carriedRecord(basename(path, '.jsonl'))
  return new ConversationParts(path, undefined, carried && carried !== path ? carried : undefined)
}

function findConversation(vendor: ChatVendor, vendorSessionId: string): string | null {
  return vendor === 'codex' ? findCodexRollout(vendorSessionId) : (findClaudeTranscript(vendorSessionId) ?? carriedRecord(vendorSessionId))
}

/** Where a conversation's file is (`oyakata session read`); null when the ID is not one or no file has it. */
export function conversationFile(vendor: ChatVendor, vendorSessionId: string): string | null {
  return isValidVendorSessionId(vendorSessionId) ? findConversation(vendor, vendorSessionId) : null
}

/** A line of a conversation's file parsed, its images left as they are in it (see parseLine). */
export function entriesOfLine(vendor: ChatVendor, line: string, at: number): ChatEntry[] {
  if (!line.trim()) return []
  // A Codex item without an ID of its own is named by where its line starts in the file.
  return vendor === 'codex' ? parseCodexRolloutLine(line, `@${at}`) : parseClaudeTranscriptLine(line)
}

function parseLine(vendor: ChatVendor, line: string, at: number): ChatEntry[] {
  // The images a tool gave go to the page as addresses, not as their data.
  return withImageAddresses(entriesOfLine(vendor, line, at))
}

/** The most tool calls read back at once. */
const DETAIL_MAX_TOOLS = 500

/** Where the first line starting at `pos` or after it (and before `end`) starts; -1 when none does. */
function lineStartFrom(file: ConversationParts, pos: number, end: number): number {
  if (pos <= 0) return 0
  // From the byte before: a line starting at `pos` itself follows a line break there.
  for (let at = pos - 1; at < end; at += LOOK_BYTES) {
    const data = file.read(at, Math.min(LOOK_BYTES, end - at))
    if (!data.length) return -1
    const nl = data.indexOf(0x0a)
    if (nl !== -1) return at + nl + 1 < end ? at + nl + 1 : -1
  }
  return -1
}

/** Where the line that the byte before `pos` is in starts. */
function lineStartBefore(file: ConversationParts, pos: number): number {
  for (let end = pos; end > 0; end -= LOOK_BYTES) {
    const start = Math.max(0, end - LOOK_BYTES)
    const nl = file.read(start, end - start).lastIndexOf(0x0a)
    if (nl !== -1) return start + nl + 1
  }
  return 0
}

/** The first line starting at `pos` or after it, before `end`; else the line `pos` is in. */
function lineStartNear(file: ConversationParts, pos: number, end: number): number {
  const after = lineStartFrom(file, pos, end)
  return after >= 0 ? after : lineStartBefore(file, pos)
}

/** The rest of a line from `pos` to its end (without its line break). */
function restOfLine(file: ConversationParts, pos: number): Buffer {
  const parts: Buffer[] = []
  for (let at = pos; ; at += LOOK_BYTES) {
    const data = file.read(at, LOOK_BYTES)
    const nl = data.indexOf(0x0a)
    parts.push(nl === -1 ? data : data.subarray(0, nl))
    if (nl !== -1 || data.length < LOOK_BYTES) return Buffer.concat(parts)
  }
}

/**
 * The lines of the file in [start, end) that name one of `ids` (found by the ID's text), parsed,
 * by where each starts. `start` is where a line starts; a line running past `end` is read whole.
 */
function linesNaming(file: ConversationParts, vendor: ChatVendor, start: number, end: number, ids: Iterable<string>, into: Map<number, ChatEntry[]>): void {
  const data = file.read(start, end - start)
  for (const id of ids) {
    const needle = Buffer.from(JSON.stringify(id))
    for (let hit = data.indexOf(needle); hit !== -1; hit = data.indexOf(needle, hit + needle.length)) {
      const from = data.lastIndexOf(0x0a, hit) + 1
      if (into.has(start + from)) continue
      const to = data.indexOf(0x0a, hit)
      const line = to !== -1 ? data.subarray(from, to) : Buffer.concat([data.subarray(from), restOfLine(file, start + data.length)])
      into.set(start + from, parseLine(vendor, line.toString('utf8'), start + from))
    }
  }
}

/** The calls and results among parsed lines, in the file's order, that are of `ids`. */
function callsOf(lines: Map<number, ChatEntry[]>, ids: ReadonlySet<string>): ChatEntry[] {
  return [...lines.keys()]
    .sort((a, b) => a - b)
    .flatMap((at) => lines.get(at)!.filter((e) => (e.kind === 'tool' && ids.has(e.id)) || (e.kind === 'tool-result' && ids.has(e.toolId))))
}

/**
 * Some tool calls of a conversation read again from its file, with their results: the page keeps
 * only the start of an old call's result (and none of an edit's lines), and asks for the rest when
 * the call is opened. Only the lines naming the calls are parsed. The file is searched from its
 * end back, a part at a time, until every call is found: a call opened is most often a recent one,
 * and a conversation can be gigabytes long.
 */
export function readToolDetail(vendor: ChatVendor, vendorSessionId: string, toolIds: readonly string[]): ChatEntry[] {
  const ids = [...new Set(toolIds.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 200))].slice(0, DETAIL_MAX_TOOLS)
  if (!ids.length || !isValidVendorSessionId(vendorSessionId)) return []
  const path = findConversation(vendor, vendorSessionId)
  if (!path) return []
  let file: ConversationParts
  try {
    file = openConversation(vendor, path)
  } catch {
    return []
  }
  try {
    const wanted = new Set(ids)
    // The calls not found yet: their results come after them, so are found by then.
    const calls = new Set(ids)
    const lines = new Map<number, ChatEntry[]>()
    for (let end = file.size; end > 0 && calls.size; ) {
      const start = end <= SEARCH_BYTES ? 0 : lineStartNear(file, end - SEARCH_BYTES, end)
      const found = lines.size
      linesNaming(file, vendor, start, end, calls, lines)
      if (lines.size > found) for (const e of callsOf(lines, calls)) if (e.kind === 'tool') calls.delete(e.id)
      end = start
    }
    return callsOf(lines, wanted)
  } finally {
    file.close()
  }
}

/** The lines of `data` (whole lines, read from `at` in the file) parsed. */
function parseLines(vendor: ChatVendor, data: Buffer, at: number): ChatEntry[] {
  const entries: ChatEntry[] = []
  let from = 0
  for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, from)) {
    entries.push(...parseLine(vendor, data.subarray(from, nl).toString('utf8'), at + from))
    from = nl + 1
  }
  return entries
}

/** About how many characters a line's entries are once sent to a phone (see shedEntryDetail). */
function lightSize(entries: readonly ChatEntry[]): number {
  return entries.reduce((sum, e) => {
    if (e.kind === 'tool-result') return sum + Math.min(e.text.length, KEPT_RESULT_CHARS) + 100
    return sum + JSON.stringify(e.kind === 'tool' && e.edits ? { ...e, edits: e.edits.map((x) => ({ ...x, lines: [] })) } : e).length
  }, 0)
}

/** Where the part of a conversation ending at `end` that a phone is given starts (see LIGHT_SENT). */
function lightStart(file: ConversationParts, vendor: ChatVendor, end: number): number {
  let sent = 0
  let said = 0
  let at = end
  while (at > 0 && end - at < LIGHT_READ_MOST && !(end - at >= END_BYTES && said >= LIGHT_SAID)) {
    const from = at <= LIGHT_LOOK ? 0 : lineStartNear(file, at - LIGHT_LOOK, at)
    const data = file.read(from, at - from)
    for (let to = data.length; to > 0; ) {
      const start = to < 2 ? 0 : data.lastIndexOf(0x0a, to - 2) + 1
      const entries = entriesOfLine(vendor, data.subarray(start, to).toString('utf8'), from + start)
      const size = lightSize(entries)
      if (sent > 0 && sent + size > LIGHT_SENT) return from + to
      sent += size
      said += entries.filter((e) => e.kind === 'user' || (e.kind === 'text' && !e.update)).length
      to = start
    }
    at = from
  }
  return at
}

/**
 * The part of a conversation before `before` (where a reading from its end started, or where the
 * last older part read started): about END_BYTES of it, from where a line starts, and the results
 * of its last calls that came after it. `from` is where it starts: 0 when it is the beginning.
 * `light`: as much as a phone is given, its calls kept short.
 */
export function readOlder(vendor: ChatVendor, vendorSessionId: string, before: number, light = false): { entries: ChatEntry[]; from: number } {
  const none = { entries: [], from: 0 }
  if (!Number.isSafeInteger(before) || before <= 0) return none
  return (
    withFile(vendor, vendorSessionId, (file, size) => {
      // Shortened since (replaced): the reader is told so by its following, which starts again.
      if (before > size) return none
      const from = light ? lightStart(file, vendor, before) : before <= END_BYTES ? 0 : lineStartNear(file, before - END_BYTES, before)
      const entries = parseLines(vendor, file.read(from, before - from), from)
      // A call near its end has its result in the part already read, where it was let go of.
      addResultsAhead(file, vendor, entries, before, size)
      return { entries: light ? shedEntryDetail(entries) : entries, from }
    }) ?? none
  )
}

/** A conversation's file opened for `read` (with its size), and closed after; null when it is not there. */
export function withFile<T>(vendor: ChatVendor, vendorSessionId: string, read: (file: ConversationParts, size: number) => T): T | null {
  if (!isValidVendorSessionId(vendorSessionId)) return null
  const path = findConversation(vendor, vendorSessionId)
  if (!path) return null
  let file: ConversationParts
  try {
    file = openConversation(vendor, path)
  } catch {
    return null
  }
  try {
    return read(file, file.size)
  } finally {
    file.close()
  }
}

/** Read complete lines off the main thread. No tool results, image data or raw records cross back. */
export function readExportPart(vendor: ChatVendor, vendorSessionId: string, from: number, previous?: ExportPart['pending']): ExportPart | null {
  return withFile(vendor, vendorSessionId, (file, size) => {
    if (!file.complete || from < 0 || from >= size) return null
    const next = from + END_BYTES >= size ? -1 : lineStartFrom(file, from + END_BYTES, size)
    const to = next === -1 ? size : next
    const data = file.read(from, to - from)
    if (data.length !== to - from || file.size !== size) return null
    const agent = vendor === 'claude' ? 'Claude Code' : 'Codex'
    const blocks: ExportPart['blocks'] = []
    const pending = new Map(previous)
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for (let pos = 0; pos < data.length;) {
      const nl = data.indexOf(0x0a, pos)
      const end = nl === -1 ? data.length : nl
      const line = decoder.decode(data.subarray(pos, end))
      const at = from + pos
      for (const block of exportLine(line, entriesOfLine(vendor, line, at), agent, at, pending)) blocks.push(block)
      pos = end + 1
    }
    return { from, to, size, blocks, ...(pending.size ? { pending: [...pending] } : {}) }
  })
}

/** Adds to a part's entries the results, after its end (`to`), of its calls that have none in it. */
function addResultsAhead(file: ConversationParts, vendor: ChatVendor, entries: ChatEntry[], to: number, size: number): void {
  const results = new Set<string>()
  for (const e of entries) if (e.kind === 'tool-result') results.add(e.toolId)
  const waiting = new Set(entries.flatMap((e) => (e.kind === 'tool' && !results.has(e.id) ? [e.id] : [])))
  if (!waiting.size || to >= size) return
  const lines = new Map<number, ChatEntry[]>()
  linesNaming(file, vendor, to, Math.min(size, to + RESULTS_AHEAD), waiting, lines)
  entries.push(...callsOf(lines, waiting).filter((e) => e.kind === 'tool-result'))
}

/** The whole lines of the file in [from, to the line start at or after `want`), parsed, as a part. */
function partFrom(file: ConversationParts, vendor: ChatVendor, from: number, want: number, size: number): ChatPart {
  const next = want >= size ? -1 : lineStartFrom(file, want, size)
  const data = file.read(from, (next === -1 ? size : next) - from)
  // A last line still being written is left for whoever follows the file from here.
  const whole = data.lastIndexOf(0x0a) + 1
  const entries = parseLines(vendor, data.subarray(0, whole), from)
  addResultsAhead(file, vendor, entries, from + whole, size)
  return { entries, from, to: from + whole, end: next === -1, size }
}

/**
 * About END_BYTES of a conversation around `at` (where a line starts: a match find found there),
 * for a reader that goes there, leaving what it read: from where a line starts, with the results of
 * its last calls that came after it. Null when the file is not there or is shorter than that now.
 */
export function readPart(vendor: ChatVendor, vendorSessionId: string, at: number): ChatPart | null {
  if (!Number.isSafeInteger(at) || at < 0) return null
  return withFile(vendor, vendorSessionId, (file, size) => {
    if (at >= size) return null
    const half = END_BYTES / 2
    const from = at <= half ? 0 : lineStartNear(file, at - half, at)
    // Past the line at `at`, however long the lines before it.
    const part = partFrom(file, vendor, from, Math.max(from + END_BYTES, at + 1), size)
    const landing = landingAt(file, vendor, at, part.to)
    return landing ? { ...part, landing } : part
  })
}

/** What the line at `at` (where one starts) shows first: its message, reply or call, as `kind:id`. */
function landingAt(file: ConversationParts, vendor: ChatVendor, at: number, to: number): string | undefined {
  if (at >= to) return
  const data = file.read(at, Math.min(to - at, LANDING_MAX))
  const end = data.indexOf(0x0a)
  if (end === -1) return
  const shown = entriesOfLine(vendor, data.subarray(0, end).toString('utf8'), at).find((e) => e.kind === 'user' || e.kind === 'text' || e.kind === 'tool')
  return shown && 'id' in shown ? `${shown.kind}:${shown.id}` : undefined
}

/** The longest line whose first message is told (see landingAt): a question with pictures can be megabytes. */
const LANDING_MAX = 16 * 1024 * 1024

/**
 * About END_BYTES of a conversation from `after` (where the part a reader has ends), for one that
 * left the end of it (readPart) and reads on towards it. Null when the file is shorter than that now.
 */
export function readNewer(vendor: ChatVendor, vendorSessionId: string, after: number): ChatPart | null {
  if (!Number.isSafeInteger(after) || after < 0) return null
  return withFile(vendor, vendorSessionId, (file, size) => (after > size ? null : partFrom(file, vendor, after, after + END_BYTES, size)))
}

/**
 * Reads what was added since the last read, at most CHUNK of it: `more` when there is more to read.
 * `reset` is true when the file was replaced or shortened. A reading from the start of a long file
 * that asks to start from its end does so (fromEnd), and `before` says where it started.
 */
export function readNew(r: Reading): { entries: ChatEntry[]; reset: boolean; more?: boolean; before?: number } {
  // Read from the file it was carried in, until something is said there and it has its own: that one is read anew.
  let own = false
  if (r.path && r.vendor === 'claude' && r.path === carriedRecords[r.vendorSessionId]) {
    const expected = r.folder ? claudeProjectFiles(r.folder, r.vendorSessionId).find((path) => existsSync(path)) : undefined
    const look = !expected && Date.now() - r.lookedAt >= LOOK_MS
    if (look) r.lookedAt = Date.now()
    const written = expected ?? (look ? findClaudeTranscript(r.vendorSessionId) : null)
    if (written) {
      Object.assign(r, { path: written, offset: 0, partial: Buffer.alloc(0), ownStart: undefined })
      own = true
    }
  }
  // A new conversation's file appears once its first message is taken. Where it will be is
  // known from the session's folder: looked at on every poll (one file), so the message shows
  // at once; the search of every folder stays as slow as before.
  if (!r.path && r.vendor === 'claude' && r.folder) {
    r.path = claudeProjectFiles(r.folder, r.vendorSessionId).find((expected) => existsSync(expected)) ?? null
  }
  if (!r.path && Date.now() - r.lookedAt >= LOOK_MS) {
    r.lookedAt = Date.now()
    r.path = findConversation(r.vendor, r.vendorSessionId)
  }
  if (!r.path) return { entries: [], reset: false }
  let file: ConversationParts
  try {
    file = openConversation(r.vendor, r.path)
  } catch {
    r.path = null
    r.lookedAt = 0
    return { entries: [], reset: false }
  }
  try {
    const size = file.size
    let reset = own
    const moved = r.ownStart !== undefined && r.ownStart !== file.ownStart
    r.ownStart = file.ownStart
    if (size < r.offset || (moved && r.offset > 0)) {
      r.offset = 0
      r.partial = Buffer.alloc(0)
      reset = true
    }
    let before: number | undefined
    if (r.offset === 0 && (r.fromEnd === 'light' || (r.fromEnd && size > END_BYTES))) {
      r.offset = r.fromEnd === 'light' ? lightStart(file, r.vendor, size) : lineStartNear(file, size - END_BYTES, size)
      if (r.offset > 0) before = r.offset
    }
    if (size === r.offset) return { entries: [], reset }
    const buf = file.read(r.offset, Math.min(size - r.offset, CHUNK))
    let lineStart = r.offset - r.partial.length
    r.offset += buf.length
    const data = Buffer.concat([r.partial, buf])
    const entries: ChatEntry[] = []
    let from = 0
    for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, from)) {
      entries.push(...parseLine(r.vendor, data.subarray(from, nl).toString('utf8'), lineStart))
      lineStart += nl + 1 - from
      from = nl + 1
    }
    r.partial = Buffer.from(data.subarray(from))
    return { entries: r.fromEnd === 'light' ? shedEntryDetail(entries) : entries, reset, more: r.offset < size, ...(before !== undefined ? { before } : {}) }
  } finally {
    file.close()
  }
}

/** How much of the end of a Codex conversation file is read for its latest turn's settings and token count. */
const INFO_READ = 512 * 1024

/** The model, effort, permissions and context usage of a Codex session, from the end of its conversation file. */
export function readCodexInfo(vendorSessionId: string): AgentInfo | null {
  if (!isValidVendorSessionId(vendorSessionId)) return null
  const path = findCodexRollout(vendorSessionId)
  if (!path) return null
  const file = openConversation('codex', path)
  try {
    const size = file.size
    const start = Math.max(0, size - INFO_READ)
    const buf = file.read(start, size - start)
    const lines = buf.toString('utf8').split('\n')
    // Starting in the middle of the file, the first line is cut.
    return codexRolloutInfo(start > 0 ? lines.slice(1) : lines)
  } finally {
    file.close()
  }
}

/** The most of a Claude Code record read for its last compaction: what is written after one is well within it. */
const COMPACTED_READ = 4 * 1024 * 1024

/**
 * The tokens left by the compaction a Claude Code conversation ends in, or null when it does not
 * end in one. Read from the end of its file, a little first, without holding up the main process.
 */
export async function readClaudeCompacted(vendorSessionId: string): Promise<number | null> {
  const path = conversationFile('claude', vendorSessionId)
  if (!path) return null
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    for (let take = 256 * 1024; ; take *= 4) {
      const start = Math.max(0, size - take)
      const buf = Buffer.alloc(size - start)
      const { bytesRead } = await file.read(buf, 0, buf.length, start)
      const lines = buf.subarray(0, bytesRead).toString('utf8').split('\n')
      // Starting in the middle of the file, the first line is cut.
      const found = claudeTokensSinceCompaction(start > 0 ? lines.slice(1) : lines)
      if (found !== undefined || start === 0 || take >= COMPACTED_READ) return found ?? null
    }
  } finally {
    await file.close()
  }
}

/** Read at most this much of a conversation for a handoff: its latest part, which is what the brief keeps. */
const HANDOFF_READ = 16 * 1024 * 1024

/** A whole conversation, read once (for a handoff), and where its file is. */
export function readConversation(vendor: ChatVendor, vendorSessionId: string): { entries: ChatEntry[]; path: string | null } {
  if (!isValidVendorSessionId(vendorSessionId)) return { entries: [], path: null }
  const path = findConversation(vendor, vendorSessionId)
  if (!path) return { entries: [], path: null }
  const file = openConversation(vendor, path)
  try {
    const size = file.size
    const start = Math.max(0, size - HANDOFF_READ)
    const data = file.read(start, size - start)
    // Starting in the middle of the file, the first line is cut: skip it.
    let from = start > 0 ? data.indexOf(0x0a) + 1 : 0
    const entries: ChatEntry[] = []
    for (let nl = data.indexOf(0x0a, from); nl !== -1; nl = data.indexOf(0x0a, from)) {
      entries.push(...parseLine(vendor, data.subarray(from, nl).toString('utf8'), start + from))
      from = nl + 1
    }
    return { entries, path }
  } finally {
    file.close()
  }
}
