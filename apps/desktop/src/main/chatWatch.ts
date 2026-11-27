// Follows a Claude Code conversation file for the chat view.
//
// Claude Code writes `<config dir>/projects/<folder>/<session id>.jsonl`, one
// JSON object per line, appending as the conversation goes on. The file is
// only read: opened, read from where the last read stopped, closed. It is
// found by its session ID in any project folder, so the folder-naming rule
// does not matter. It may not exist yet when a session has just started.

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isValidVendorSessionId, parseClaudeTranscriptLine, type ChatEntry } from '@oyakata/core'

const POLL_MS = 600
/** Read at most this much per poll, so a huge file is shown in steps instead of freezing the app. */
const CHUNK = 4 * 1024 * 1024

interface Watch {
  vendorSessionId: string
  path: string | null
  offset: number
  /** The end of the last read when it stopped in the middle of a line. */
  partial: string
  timer: ReturnType<typeof setInterval>
}

const watches = new Map<string, Watch>()

function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
}

function findTranscript(vendorSessionId: string): string | null {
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

/** Reads what was added since the last read. `reset` is true when the file was replaced or shortened. */
function readNew(w: Watch): { entries: ChatEntry[]; reset: boolean } {
  if (!w.path) w.path = findTranscript(w.vendorSessionId)
  if (!w.path) return { entries: [], reset: false }
  let fd: number
  try {
    fd = openSync(w.path, 'r')
  } catch {
    w.path = null
    return { entries: [], reset: false }
  }
  try {
    const size = fstatSync(fd).size
    let reset = false
    if (size < w.offset) {
      w.offset = 0
      w.partial = ''
      reset = true
    }
    if (size === w.offset) return { entries: [], reset }
    const length = Math.min(size - w.offset, CHUNK)
    const buf = Buffer.alloc(length)
    const read = readSync(fd, buf, 0, length, w.offset)
    w.offset += read
    const text = w.partial + buf.subarray(0, read).toString('utf8')
    const lines = text.split('\n')
    w.partial = lines.pop() ?? ''
    return { entries: lines.flatMap((l) => (l.trim() ? parseClaudeTranscriptLine(l) : [])), reset }
  } finally {
    closeSync(fd)
  }
}

/**
 * Starts following a session's conversation and sends what is read through
 * `send`. The first send holds everything so far.
 */
export function watchChat(
  sessionId: string,
  vendorSessionId: string,
  send: (entries: ChatEntry[], reset: boolean) => void,
): boolean {
  unwatchChat(sessionId)
  if (!isValidVendorSessionId(vendorSessionId)) return false
  const w: Watch = {
    vendorSessionId,
    path: null,
    offset: 0,
    partial: '',
    timer: setInterval(() => tick(), POLL_MS),
  }
  const tick = () => {
    try {
      const { entries, reset } = readNew(w)
      if (entries.length || reset) send(entries, reset)
    } catch {
      // A file being written can fail to read for a moment; the next poll tries again.
    }
  }
  watches.set(sessionId, w)
  // Everything so far, at once, marked as a fresh start.
  const first = readNew(w)
  send(first.entries, true)
  return true
}

export function unwatchChat(sessionId: string): void {
  const w = watches.get(sessionId)
  if (!w) return
  clearInterval(w.timer)
  watches.delete(sessionId)
}

export function unwatchAllChats(): void {
  for (const id of [...watches.keys()]) unwatchChat(id)
}
