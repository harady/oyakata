// Looks for a word inside the text of past conversations, for the History search. A record can be
// hundreds of MB, so a file is read in blocks and never whole, a line is parsed only when the
// word is in it, and the search can be stopped between blocks (a newer search, or a time limit).
// The word is looked for in the bytes as they are, in one buffer for the whole search: made into
// text first, thousands of files leave tens of MB of it behind for as long as the worker lives.

import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { isCodexInjected } from '@oyakata/core'
import { BODY_MATCH_MAX, BODY_SEARCH_SECONDS, type HistoryMatch } from '../shared/api.ts'

const BLOCK = 4 * 1024 * 1024
/** How much of a block is looked through at once: V8 keeps larger strings apart, and gives their memory back late. */
const PIECE = 64 * 1024
/** A line longer than this (an image, a huge tool result) is passed over. */
const LINE_MAX = 1024 * 1024
/** The most bytes a line of LINE_MAX characters takes. */
const LINE_BYTES = 3 * LINE_MAX
const NEWLINE = 10
const SNIPPET_SIDE = 40

/** The longest stretch of the word that JSON writes as it is (a quote or a backslash is escaped there). */
function plainPart(needle: string): string {
  return needle.split(/["\\]/).reduce((a, b) => (b.length > a.length ? b : a), '')
}

const upper = (code: number): number => {
  const up = String.fromCharCode(code).toUpperCase()
  return up.length === 1 && !(code >= 0x80 && up.charCodeAt(0) < 0x80) ? up.charCodeAt(0) : code
}
/** The bytes of a character, each as an escape of a regular expression. */
const bytesOf = (text: string): string => [...Buffer.from(text, 'utf8')].map((b) => `\\x${b.toString(16).padStart(2, '0')}`).join('')

/** The last one made: a search asks for it anew for each file. */
let made: { plain: string; finder: RegExp } | null = null
/**
 * Finds `plain` in UTF-8 bytes read as Latin-1, case apart as the `i` of a regular expression is:
 * the other cases of a letter outside ASCII are bytes of their own, and are listed. It may also find
 * bytes that only look alike (`i` takes 0xE3 for 0xC3); the line is then looked at as text.
 */
function byteFinder(plain: string): RegExp {
  if (made?.plain === plain) return made.finder
  const cased = new Map<number, string[]>()
  for (const c of plain) if (c.length === 1 && c > '\x7f') cased.set(upper(c.charCodeAt(0)), [])
  if (cased.size) for (let code = 0x80; code < 0x10000; code++) cased.get(upper(code))?.push(bytesOf(String.fromCharCode(code)))
  const parts = [...plain].map((c) => {
    const forms = c.length === 1 && c > '\x7f' ? cased.get(upper(c.charCodeAt(0)))! : []
    return forms.length > 1 ? `(?:${forms.join('|')})` : bytesOf(c)
  })
  made = { plain, finder: new RegExp(parts.join(''), 'gi') }
  return made.finder
}

/**
 * What an agent keeps beside what was said, on every line of a record: the folder and branch it
 * works in, IDs, versions, what kind of line it is. Nobody said it, and it would find every conversation.
 */
const KEPT_BESIDE = new Set([
  'type', 'subtype', 'role', 'cwd', 'gitBranch', 'version', 'model', 'timestamp', 'userType', 'entrypoint', 'phase', 'stop_reason', 'status', 'signature', 'encrypted_content',
  'id', 'uuid', 'parentUuid', 'leafUuid', 'sessionId', 'thread_id', 'turn_id', 'root_turn_id', 'call_id', 'tool_use_id',
])
/** What a tool was given: all of it is the agent's words. */
const GIVEN = new Set(['input', 'arguments'])

/** The text values of a part of a line (never its keys), as one flat list. */
function leaves(value: unknown, into: string[], all = false, depth = 0): void {
  if (typeof value === 'string') into.push(value)
  else if (depth < 12 && Array.isArray(value)) for (const v of value) leaves(v, into, all, depth + 1)
  else if (depth < 12 && value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) if (all || typeof v !== 'string' || !KEPT_BESIDE.has(key)) leaves(v, into, all || GIVEN.has(key), depth + 1)
  }
}

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (value && typeof value === 'object' ? value as Obj : {})

/** Codex's lines that hold what was said or done; its others say how it was started and set, its instructions among them. */
const CODEX_SAID = new Set(['response_item', 'event_msg'])
const CODEX_NOT_SAID = new Set(['additional_tools', 'tool_search_output', 'thread_settings_applied', 'token_count'])

/**
 * The parts of a parsed line that hold what was said or done. Both agents also write down what they
 * were told by their own program (instructions, lists of tools and skills), the same in every
 * conversation. A line of neither is taken whole.
 */
function saidIn(line: Obj): unknown {
  if (line.payload && typeof line.payload === 'object') {
    const payload = obj(line.payload)
    if (line.type === 'compacted') return payload.message
    if (!CODEX_SAID.has(String(line.type)) || CODEX_NOT_SAID.has(String(payload.type)) || payload.role === 'developer' || payload.role === 'system') return null
    if (payload.role !== 'user' || !Array.isArray(payload.content)) return payload
    return payload.content.filter((part) => !isCodexInjected(String(obj(part).text ?? '')))
  }
  if (typeof line.sessionId !== 'string') return line
  if (line.type === 'attachment') {
    const attachment = obj(line.attachment)
    return attachment.type === 'queued_command' ? attachment.prompt : attachment.type === 'file' ? attachment.content : null
  }
  return [line.message, line.toolUseResult, line.content, line.lastPrompt, line.customTitle, line.aiTitle, line.summary]
}

/** A short stretch of `text` around the first place `lower` (the word, lower case) is in it, or null. */
export function snippetOf(text: string, lower: string): string | null {
  // In the text as it is: a position found in a lower-cased copy is off after a capital dotted I.
  const at = text.search(new RegExp(lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
  if (at < 0) return null
  const from = Math.max(0, at - SNIPPET_SIDE)
  const to = Math.min(text.length, at + lower.length + SNIPPET_SIDE)
  return (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (to < text.length ? '…' : '')
}

function snippetInLine(line: string, lower: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  const texts: string[] = []
  leaves(saidIn(obj(parsed)), texts)
  for (const text of texts) {
    const found = snippetOf(text, lower)
    if (found) return found
  }
  return null
}

/** What the files of a search are read into: a block, with the start of a line cut off at the end of the one before. */
export interface SearchBuffer {
  bytes: Buffer
}
const searchBuffer = (): SearchBuffer => ({ bytes: Buffer.allocUnsafeSlow(BLOCK) })
/** The buffer of a search that ended, for the next: one for each letter typed would be let go of late. */
let spare: SearchBuffer | null = null

/**
 * A snippet around the first place `word` is in the text of a conversation's file (not in its
 * field names), or null: not there, `stop()` said so, or the file could not be read.
 */
export async function searchConversationFile(file: string, word: string, stop: () => boolean): Promise<string | null> {
  return (await firstMatch(file, word, stop, searchBuffer()))?.snippet ?? null
}

async function firstMatch(file: string, word: string, stop: () => boolean, into: SearchBuffer): Promise<HistoryMatch | null> {
  const lower = word.trim().toLowerCase()
  const plain = plainPart(lower)
  if (!lower || !plain) return null
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return null
  try {
    const size = (await handle.stat()).size
    const finder = byteFinder(plain)
    let carry = 0
    for (let at = 0; at < size; ) {
      if (stop()) return null
      // The start of a long line leaves little room: a larger buffer, for the rest of the search.
      if (into.bytes.length - carry < BLOCK / 2) {
        const larger = Buffer.allocUnsafeSlow(carry + BLOCK)
        into.bytes.copy(larger, 0, 0, carry)
        into.bytes = larger
      }
      const { bytes } = into
      const { bytesRead } = await handle.read(bytes, carry, bytes.length - carry, at)
      if (bytesRead <= 0) break
      at += bytesRead
      const filled = carry + bytesRead
      // Lines are whole up to the last newline; the rest waits for the next block (or the end).
      const end = at >= size ? filled : bytes.subarray(0, filled).lastIndexOf(NEWLINE) + 1
      const found = snippetInLines(bytes.subarray(0, end), finder, lower)
      if (found) return { ...found, at: at - filled + found.at, file, size }
      carry = filled - end > LINE_BYTES ? 0 : filled - end
      bytes.copyWithin(0, filled - carry, filled)
    }
    return null
  } finally {
    await handle.close()
  }
}

/** A snippet of the first line of `lines` (whole ones) with the word in what was said. */
function snippetInLines(lines: Buffer, finder: RegExp, lower: string): Omit<HistoryMatch, 'file' | 'size'> | null {
  for (let from = 0; from < lines.length; ) {
    // Whole lines, as many as fit in a piece, or one longer than that.
    let to = Math.min(from + PIECE, lines.length)
    if (to < lines.length) {
      const last = lines.lastIndexOf(NEWLINE, to - 1)
      const next = last >= from ? last : lines.indexOf(NEWLINE, to)
      to = next < 0 ? lines.length : next + 1
    }
    const piece = to - from > LINE_BYTES ? '' : lines.toString('latin1', from, to)
    finder.lastIndex = 0
    for (let hit = finder.exec(piece); hit; hit = finder.exec(piece)) {
      const start = piece.lastIndexOf('\n', hit.index) + 1
      const newline = piece.indexOf('\n', hit.index)
      const stopAt = newline < 0 ? piece.length : newline
      const line = lines.toString('utf8', from + start, from + stopAt)
      const found = line.length <= LINE_MAX ? snippetInLine(line, lower) : null
      if (found) return {
        snippet: found, at: from + start, length: stopAt - start,
        digest: createHash('sha256').update(lines.subarray(from + start, from + stopAt)).digest('hex'),
      }
      finder.lastIndex = stopAt + 1
    }
    from = to
  }
  return null
}

type BodyMatch = HistoryMatch

/**
 * Searches `files` (newest first) one by one, nothing in parallel, until the time limit or `max`
 * found. `complete` is false when it stopped before the last file, and `stopped` says why, unless
 * it was `superseded`.
 */
export async function searchFiles(files: readonly string[], word: string, max: number, seconds = BODY_SEARCH_SECONDS, superseded: () => boolean = () => false): Promise<{ matches: BodyMatch[]; complete: boolean; stopped?: 'matches' | 'time' }> {
  const until = Date.now() + seconds * 1000
  const stop = () => superseded() || Date.now() > until
  const matches: BodyMatch[] = []
  const partial = () => ({ matches, complete: false, ...(superseded() ? {} : { stopped: matches.length >= max ? 'matches' as const : 'time' as const }) })
  const buffer = spare ?? searchBuffer()
  spare = null
  try {
    for (const file of files) {
      if (stop() || matches.length >= max) return partial()
      const match = await firstMatch(file, word, stop, buffer)
      if (match) matches.push(match)
    }
    return stop() ? partial() : { matches, complete: true }
  } finally {
    spare = buffer
  }
}

let current = 0

/** Stops the search under way, if any (a new one starts, or the window asks). */
export function cancelBodySearch(): void {
  current++
}

/** The History tab's search: a newer one stops the older (whose window has no use for the answer). */
export function searchBodies(files: readonly string[], word: string, seconds = BODY_SEARCH_SECONDS): Promise<{ matches: BodyMatch[]; complete: boolean; stopped?: 'matches' | 'time' }> {
  const mine = ++current
  return searchFiles(files, word, BODY_MATCH_MAX, seconds, () => mine !== current)
}
