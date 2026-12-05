// Finding and reading a vendor's conversation file. Done in the chat worker (chatWorker.ts) for the
// chat view and what it asks for, so that reading and parsing a long conversation never holds up
// the main process; the main process itself only finds a file (`conversationFile`) and reads the
// end of a Codex one (`readCodexInfo`).
//
// Claude Code writes `<config dir>/projects/<folder>/<session id>.jsonl`;
// Codex writes `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`.
// Both are one JSON object per line, appended as the conversation goes on.
// The file is only read: opened, read from where the last read stopped,
// closed. It is found by its session ID, so the folder-naming rules do not
// matter. It may not exist yet when a session has just started.

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { codexRolloutInfo, isValidVendorSessionId, parseClaudeTranscriptLine, parseCodexRolloutLine, type AgentInfo, type ChatEntry } from '@oyakata/core'
import { withImageAddresses } from './chatImages'

export type ChatVendor = 'claude' | 'codex'

/** Read at most this much at once, so a huge file is shown in steps. */
const CHUNK = 4 * 1024 * 1024
/** How often a file that does not exist yet is looked for. */
const LOOK_MS = 2000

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
}

export function newReading(vendor: ChatVendor, vendorSessionId: string, from: number, folder?: string): Reading {
  return { vendor, vendorSessionId, path: null, lookedAt: 0, offset: Number.isSafeInteger(from) && from > 0 ? from : 0, partial: Buffer.alloc(0), folder }
}

/** Where the reading has got to: the end of the last whole line. */
export const readingAt = (r: Reading): number => r.offset - r.partial.length

function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
}

/**
 * Where Claude Code keeps the conversations of a folder: under its projects, the folder's path
 * with every character other than a letter or a digit made a dash.
 */
function claudeProjectFile(cwd: string, vendorSessionId: string): string {
  return join(claudeConfigDir(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${vendorSessionId}.jsonl`)
}

function findClaudeTranscript(vendorSessionId: string): string | null {
  const projects = join(claudeConfigDir(), 'projects')
  let folders: string[]
  try {
    folders = readdirSync(projects)
  } catch {
    return null
  }
  for (const folder of folders) {
    const path = join(projects, folder, `${vendorSessionId}.jsonl`)
    if (existsSync(path)) return path
  }
  return null
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort().reverse()
  } catch {
    return []
  }
}

function findCodexRollout(vendorSessionId: string): string | null {
  const root = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')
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

function findConversation(vendor: ChatVendor, vendorSessionId: string): string | null {
  return vendor === 'codex' ? findCodexRollout(vendorSessionId) : findClaudeTranscript(vendorSessionId)
}

/** Where a conversation's file is (`oyakata session read`); null when the ID is not one or no file has it. */
export function conversationFile(vendor: ChatVendor, vendorSessionId: string): string | null {
  return isValidVendorSessionId(vendorSessionId) ? findConversation(vendor, vendorSessionId) : null
}

function parseLine(vendor: ChatVendor, line: string, at: number): ChatEntry[] {
  if (!line.trim()) return []
  // A Codex item without an ID of its own is named by where its line starts in the file.
  const entries = vendor === 'codex' ? parseCodexRolloutLine(line, `@${at}`) : parseClaudeTranscriptLine(line)
  // The images a tool gave go to the page as addresses, not as their data.
  return withImageAddresses(entries)
}

/** The most tool calls read back at once. */
const DETAIL_MAX_TOOLS = 500

/**
 * Some tool calls of a conversation read again from its file, with their results: the page keeps
 * only the start of an old call's result (and none of an edit's lines), and asks for the rest when
 * the call is opened. Only the lines naming the calls are parsed.
 */
export async function readToolDetail(vendor: ChatVendor, vendorSessionId: string, toolIds: readonly string[]): Promise<ChatEntry[]> {
  const ids = [...new Set(toolIds.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 200))].slice(0, DETAIL_MAX_TOOLS)
  if (!ids.length || !isValidVendorSessionId(vendorSessionId)) return []
  const path = findConversation(vendor, vendorSessionId)
  if (!path) return []
  let data: Buffer
  try {
    data = await readFile(path)
  } catch {
    return []
  }
  // Where each line naming one of the calls starts (its call, its result), found by the ID's text.
  const starts = new Set<number>()
  for (const id of ids) {
    const needle = Buffer.from(JSON.stringify(id))
    for (let hit = data.indexOf(needle); hit !== -1; hit = data.indexOf(needle, hit + needle.length)) starts.add(data.lastIndexOf(0x0a, hit) + 1)
  }
  const wanted = new Set(ids)
  const out: ChatEntry[] = []
  for (const start of [...starts].sort((a, b) => a - b)) {
    const end = data.indexOf(0x0a, start)
    const line = data.subarray(start, end === -1 ? data.length : end).toString('utf8')
    for (const e of parseLine(vendor, line, start)) {
      if ((e.kind === 'tool' && wanted.has(e.id)) || (e.kind === 'tool-result' && wanted.has(e.toolId))) out.push(e)
    }
  }
  return out
}

/**
 * Reads what was added since the last read, at most CHUNK of it: `more` when there is more to read.
 * `reset` is true when the file was replaced or shortened.
 */
export function readNew(r: Reading): { entries: ChatEntry[]; reset: boolean; more?: boolean } {
  // A new conversation's file appears once its first message is taken. Where it will be is
  // known from the session's folder: looked at on every poll (one file), so the message shows
  // at once; the search of every folder stays as slow as before.
  if (!r.path && r.vendor === 'claude' && r.folder) {
    const expected = claudeProjectFile(r.folder, r.vendorSessionId)
    if (existsSync(expected)) r.path = expected
  }
  if (!r.path && Date.now() - r.lookedAt >= LOOK_MS) {
    r.lookedAt = Date.now()
    r.path = findConversation(r.vendor, r.vendorSessionId)
  }
  if (!r.path) return { entries: [], reset: false }
  let fd: number
  try {
    fd = openSync(r.path, 'r')
  } catch {
    r.path = null
    r.lookedAt = 0
    return { entries: [], reset: false }
  }
  try {
    const size = fstatSync(fd).size
    let reset = false
    if (size < r.offset) {
      r.offset = 0
      r.partial = Buffer.alloc(0)
      reset = true
    }
    if (size === r.offset) return { entries: [], reset }
    const length = Math.min(size - r.offset, CHUNK)
    const buf = Buffer.alloc(length)
    const read = readSync(fd, buf, 0, length, r.offset)
    let lineStart = r.offset - r.partial.length
    r.offset += read
    const data = Buffer.concat([r.partial, buf.subarray(0, read)])
    const entries: ChatEntry[] = []
    let from = 0
    for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, from)) {
      entries.push(...parseLine(r.vendor, data.subarray(from, nl).toString('utf8'), lineStart))
      lineStart += nl + 1 - from
      from = nl + 1
    }
    r.partial = Buffer.from(data.subarray(from))
    return { entries, reset, more: r.offset < size }
  } finally {
    closeSync(fd)
  }
}

/** How much of the end of a Codex conversation file is read for its latest turn's settings and token count. */
const INFO_READ = 512 * 1024

/** The model, effort, permissions and context usage of a Codex session, from the end of its conversation file. */
export function readCodexInfo(vendorSessionId: string): AgentInfo | null {
  if (!isValidVendorSessionId(vendorSessionId)) return null
  const path = findCodexRollout(vendorSessionId)
  if (!path) return null
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const start = Math.max(0, size - INFO_READ)
    const buf = Buffer.alloc(size - start)
    const read = readSync(fd, buf, 0, buf.length, start)
    const lines = buf.subarray(0, read).toString('utf8').split('\n')
    // Starting in the middle of the file, the first line is cut.
    return codexRolloutInfo(start > 0 ? lines.slice(1) : lines)
  } finally {
    closeSync(fd)
  }
}

/** Read at most this much of a conversation for a handoff: its latest part, which is what the brief keeps. */
const HANDOFF_READ = 16 * 1024 * 1024

/** A whole conversation, read once (for a handoff), and where its file is. */
export function readConversation(vendor: ChatVendor, vendorSessionId: string): { entries: ChatEntry[]; path: string | null } {
  if (!isValidVendorSessionId(vendorSessionId)) return { entries: [], path: null }
  const path = findConversation(vendor, vendorSessionId)
  if (!path) return { entries: [], path: null }
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const start = Math.max(0, size - HANDOFF_READ)
    const buf = Buffer.alloc(size - start)
    const read = readSync(fd, buf, 0, buf.length, start)
    const data = buf.subarray(0, read)
    // Starting in the middle of the file, the first line is cut: skip it.
    let from = start > 0 ? data.indexOf(0x0a) + 1 : 0
    const entries: ChatEntry[] = []
    for (let nl = data.indexOf(0x0a, from); nl !== -1; nl = data.indexOf(0x0a, from)) {
      entries.push(...parseLine(vendor, data.subarray(from, nl).toString('utf8'), start + from))
      from = nl + 1
    }
    return { entries, path }
  } finally {
    closeSync(fd)
  }
}
