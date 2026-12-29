// Grok Build's status in a terminal, read from the record it keeps of the conversation (see
// grokEvents.ts in core) as it grows: nothing is placed in Grok's own settings, and nothing runs in
// Grok. Its record is found by the conversation's ID (the app gives a new one with --session-id, or
// resumes one), in whichever folder of `<GROK_HOME>/sessions` Grok put it.
//
// One small timer a Grok session: it looks for the record until it is there (Grok writes it at
// its first turn), then reads what was added to it, from where it ended when the watch began.

import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { GROK_EVENTS_FILE, grokEventHook, type AgentHookEvent } from '@oyakata/core'
import { grokHome } from './vendorHome.ts'
import { timed } from '../shared/slowCalls.ts'

/** How often the record is looked at. */
const EVERY_MS = 1000
/** At most this much is read in one look (a record grows by small lines). */
const MAX_READ = 256 * 1024

const watches = new Map<string, () => void>()

function sessionsRoot(): string {
  return join(grokHome(), 'sessions')
}

/** The conversation's record, in whichever folder Grok keeps it; null until there is one. */
function findRecord(conversationId: string): string | null {
  let folders: string[]
  try {
    folders = readdirSync(sessionsRoot())
  } catch {
    return null
  }
  for (const folder of folders) {
    const file = join(sessionsRoot(), folder, conversationId, GROK_EVENTS_FILE)
    try {
      if (statSync(file).isFile()) return file
    } catch {
      // Not in this folder.
    }
  }
  return null
}

/**
 * Reads a session's Grok conversation's record as it grows, telling each line that says something
 * of its status as a hook event. A watch begun again for the session replaces the one before.
 */
export function watchGrokConversation(sessionId: string, conversationId: string, onEvent: (event: AgentHookEvent) => void): void {
  stopWatchingGrok(sessionId)
  if (!/^[\w-]{1,128}$/.test(conversationId)) return
  let file: string | null = null
  // Where the record ended when it was found: what came before is an earlier run's (resumed).
  let at = -1
  let rest = ''
  let lookedFor = 0
  const look = (): void => {
    if (!file) {
      // Looked for less often once a while has passed with none (a session left idle).
      if (++lookedFor > 60 && lookedFor % 5 !== 0) return
      file = findRecord(conversationId)
      if (!file) return
    }
    let size: number
    try {
      size = statSync(file).size
    } catch {
      return
    }
    if (at < 0) {
      // Found while the watch began: what is there now is past. Found later: it is all new.
      at = lookedFor <= 1 ? size : 0
    }
    if (size < at) at = 0
    if (size === at) return
    const length = Math.min(size - at, MAX_READ)
    const buffer = Buffer.alloc(length)
    let fd = -1
    try {
      fd = openSync(file, 'r')
      readSync(fd, buffer, 0, length, at)
    } catch {
      return
    } finally {
      if (fd >= 0) closeSync(fd)
    }
    at += length
    const text = rest + buffer.toString('utf8')
    const lines = text.split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const event = grokEventHook(line)
      if (event) onEvent(event)
    }
  }
  timed('reading what Grok did', look)
  const timer = setInterval(() => timed('reading what Grok did', look), EVERY_MS)
  watches.set(sessionId, () => clearInterval(timer))
}

/** The session's process ended, or it was stopped: its record is no longer read. */
export function stopWatchingGrok(sessionId: string): void {
  watches.get(sessionId)?.()
  watches.delete(sessionId)
}
