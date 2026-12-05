// Follows a vendor's conversation file for the chat view.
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
import { StartsOverAndOver } from './startsOverAndOver'

const POLL_MS = 600
/** Read at most this much per poll, so a huge file is shown in steps instead of freezing the app. */
const CHUNK = 4 * 1024 * 1024
/** How often a file that does not exist yet is looked for. */
const LOOK_MS = 2000

export type ChatVendor = 'claude' | 'codex'

interface Watch {
  vendor: ChatVendor
  vendorSessionId: string
  path: string | null
  /** When the file was last looked for, so a missing file is not searched for on every poll. */
  lookedAt: number
  offset: number
  /** The end of the last read when it stopped in the middle of a line, as bytes (a character may be cut). */
  partial: Buffer
  /** Unset until its first read (see RESTART_WAIT_MS). */
  timer?: ReturnType<typeof setInterval>
  /** The session's folder, when known: where Claude Code will write its conversation. */
  folder?: () => string | undefined
}

const watches = new Map<string, Watch>()

/**
 * A reader starting to follow a conversation over and over (see StartsOverAndOver): its first read
 * waits this long, and is not done if the reader lets go of it meanwhile, as such a page does.
 */
const RESTART_WAIT_MS = 1000
const restarts = new StartsOverAndOver((line) => console.warn(line))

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
 * the call is opened. Read without holding up the app; only the lines naming the calls are parsed.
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
function readNew(w: Watch): { entries: ChatEntry[]; reset: boolean; more?: boolean } {
  // A new conversation's file appears once its first message is taken. Where it will be is
  // known from the session's folder: looked at on every poll (one file), so the message shows
  // at once; the search of every folder stays as slow as before.
  if (!w.path && w.vendor === 'claude') {
    const cwd = w.folder?.()
    const expected = cwd ? claudeProjectFile(cwd, w.vendorSessionId) : null
    if (expected && existsSync(expected)) w.path = expected
  }
  if (!w.path && Date.now() - w.lookedAt >= LOOK_MS) {
    w.lookedAt = Date.now()
    w.path = findConversation(w.vendor, w.vendorSessionId)
  }
  if (!w.path) return { entries: [], reset: false }
  let fd: number
  try {
    fd = openSync(w.path, 'r')
  } catch {
    w.path = null
    w.lookedAt = 0
    return { entries: [], reset: false }
  }
  try {
    const size = fstatSync(fd).size
    let reset = false
    if (size < w.offset) {
      w.offset = 0
      w.partial = Buffer.alloc(0)
      reset = true
    }
    if (size === w.offset) return { entries: [], reset }
    const length = Math.min(size - w.offset, CHUNK)
    const buf = Buffer.alloc(length)
    const read = readSync(fd, buf, 0, length, w.offset)
    let lineStart = w.offset - w.partial.length
    w.offset += read
    const data = Buffer.concat([w.partial, buf.subarray(0, read)])
    const entries: ChatEntry[] = []
    let from = 0
    for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, from)) {
      entries.push(...parseLine(w.vendor, data.subarray(from, nl).toString('utf8'), lineStart))
      lineStart += nl + 1 - from
      from = nl + 1
    }
    w.partial = Buffer.from(data.subarray(from))
    return { entries, reset, more: w.offset < size }
  } finally {
    closeSync(fd)
  }
}

/**
 * Starts following a session's conversation for one reader (`key`: a window's page, or a phone,
 * with the session) and sends what is read through `send`, with where the reading has got to (the
 * end of the last whole line). Each reader follows on its own, from where it got to.
 * The first send holds everything so far, or, given where an earlier reading
 * stopped (`from`, for a chat shown again), what came after it: a file that is
 * shorter than that now is read again from its start. A long file is read a piece at a time,
 * one piece after another (each sent as it is read), and `caughtUp` says when the end is reached.
 */
export function watchChat(
  key: string,
  vendor: ChatVendor,
  vendorSessionId: string,
  send: (entries: ChatEntry[], reset: boolean, at: number, caughtUp: boolean) => void,
  from = 0,
  folder?: () => string | undefined,
  /** How the log names the session, should the reader start over and over (see RESTART_WAIT_MS). */
  label: () => string = () => 'a session',
): boolean {
  unwatchChat(key)
  if (!isValidVendorSessionId(vendorSessionId)) return false
  const w: Watch = {
    vendor,
    vendorSessionId,
    path: null,
    lookedAt: 0,
    offset: Number.isSafeInteger(from) && from > 0 ? from : 0,
    partial: Buffer.alloc(0),
    folder,
  }
  const at = () => w.offset - w.partial.length
  const tick = () => {
    try {
      const { entries, reset, more } = readNew(w)
      if (entries.length || reset) send(entries, reset, at(), !more)
    } catch {
      // A file being written can fail to read for a moment; the next poll tries again.
    }
  }
  watches.set(key, w)
  const catchUp = () => {
    if (watches.get(key) !== w) return
    try {
      const { entries, reset, more } = readNew(w)
      send(entries, reset, at(), !more)
      if (more) setImmediate(catchUp)
    } catch {
      // The polls go on from where it got to.
    }
  }
  // Everything so far (or since `from`); from the start, it is marked as a fresh start. A file
  // longer than one read goes on being read at once, a piece at a time, not a piece per poll: the
  // chat knows where it was read only once it has the end.
  const begin = () => {
    if (watches.get(key) !== w) return
    w.timer = setInterval(() => tick(), POLL_MS)
    const first = readNew(w)
    send(first.entries, w.offset === 0 || first.reset || from === 0, at(), !first.more)
    if (first.more) setImmediate(catchUp)
  }
  if (!restarts.note(key, label, RESTART_WAIT_MS)) begin()
  else {
    setTimeout(() => {
      try {
        begin()
      } catch {
        // The polls go on from where it got to.
      }
    }, RESTART_WAIT_MS)
  }
  return true
}

export function unwatchChat(key: string): void {
  const w = watches.get(key)
  if (!w) return
  clearInterval(w.timer)
  watches.delete(key)
}

/** Stops every reader's following that `gone` says has gone (a window closed, a phone away). */
export function unwatchChatsOf(gone: (key: string) => boolean): void {
  for (const key of [...watches.keys()]) if (gone(key)) unwatchChat(key)
}

export function unwatchAllChats(): void {
  for (const id of [...watches.keys()]) unwatchChat(id)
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
