// Looks for a word inside the text of past conversations, for the History search. A record can be
// hundreds of MB, so a file is read in blocks and never whole, a line is parsed only when the
// word is in it, and the search can be stopped between blocks (a newer search, or a time limit).

import { open } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import { isCodexInjected } from '@oyakata/core'
import { BODY_MATCH_MAX, BODY_SEARCH_SECONDS } from '../shared/api.ts'

const BLOCK = 4 * 1024 * 1024
/** A line longer than this (an image, a huge tool result) is passed over. */
const LINE_MAX = 1024 * 1024
const SNIPPET_SIDE = 40

/** The longest stretch of the word that JSON writes as it is (a quote or a backslash is escaped there). */
function plainPart(needle: string): string {
  return needle.split(/["\\]/).reduce((a, b) => (b.length > a.length ? b : a), '')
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

/**
 * A snippet around the first place `word` is in the text of a conversation's file (not in its
 * field names), or null: not there, `stop()` said so, or the file could not be read.
 */
export async function searchConversationFile(file: string, word: string, stop: () => boolean): Promise<string | null> {
  const lower = word.trim().toLowerCase()
  const plain = plainPart(lower)
  if (!lower || !plain) return null
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return null
  try {
    const size = (await handle.stat()).size
    const decoder = new StringDecoder('utf8')
    const block = Buffer.alloc(BLOCK)
    let carry = ''
    for (let at = 0; at < size; ) {
      if (stop()) return null
      const { bytesRead } = await handle.read(block, 0, BLOCK, at)
      if (bytesRead <= 0) break
      at += bytesRead
      const text = carry + decoder.write(block.subarray(0, bytesRead))
      // Lines are whole up to the last newline; the rest waits for the next block (or the end).
      const end = at >= size ? text.length : text.lastIndexOf('\n') + 1
      carry = text.slice(end)
      if (carry.length > LINE_MAX) carry = ''
      const whole = text.slice(0, end)
      // Looked for in the text as it is, case apart: lower-casing the block first would move every
      // position after a letter that grows when lower-cased (a capital dotted I), and the loop below
      // would then find the same place again for ever.
      const finder = new RegExp(plain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
      for (let from = 0; ; ) {
        finder.lastIndex = from
        const hit = finder.exec(whole)?.index ?? -1
        if (hit < 0) break
        const start = whole.lastIndexOf('\n', hit) + 1
        const stopAt = whole.indexOf('\n', hit)
        const lineEnd = stopAt < 0 ? whole.length : stopAt
        if (lineEnd - start <= LINE_MAX) {
          const found = snippetInLine(whole.slice(start, lineEnd), lower)
          if (found) return found
        }
        from = lineEnd + 1
      }
    }
    return null
  } finally {
    await handle.close()
  }
}

export interface BodyMatch {
  file: string
  snippet: string
}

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
  for (const file of files) {
    if (stop() || matches.length >= max) return partial()
    const snippet = await searchConversationFile(file, word, stop)
    if (snippet) matches.push({ file, snippet })
  }
  return stop() ? partial() : { matches, complete: true }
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
