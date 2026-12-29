// Finds the conversation ID of a Codex session started by the app.
//
// Codex has no flag to choose the conversation ID up front, but it writes
// each conversation to `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl`,
// and the first line names the ID and the working folder. After a fresh
// launch the app looks for a new file in the session's folder until it finds
// one or the session ends. Codex creates the file lazily, so this can take
// until the first prompt.

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseCodexSessionMeta, pickCodexSession, type CodexSessionMeta } from '@oyakata/core'
import { codexHome } from './vendorHome.ts'
import { timed } from '../shared/slowCalls.ts'

const POLL_MS = 3000
const MAX_FIRST_LINE = 4 * 1024 * 1024

interface Watch {
  /** The Codex folder the session writes in. */
  home: string
  cwd: string
  startedAt: number
  taken: Set<string>
  timer: NodeJS.Timeout
}

const watches = new Map<string, Watch>()

/** Local-date folders Codex may have written to since `since`. */
function dayFolders(home: string, since: number): string[] {
  const days = new Set<string>()
  // A calendar day at a time: steps of 24 hours can pass over a day the clocks make shorter.
  const d = new Date(since - 86_400_000)
  d.setHours(12, 0, 0, 0)
  const last = new Date(Date.now() + 86_400_000).setHours(23, 59, 59, 999)
  for (; d.getTime() <= last; d.setDate(d.getDate() + 1)) {
    days.add(join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')))
  }
  return [...days].filter((d) => existsSync(d))
}

function readFirstLine(file: string): string | null {
  const fd = openSync(file, 'r')
  try {
    const chunk = Buffer.alloc(64 * 1024)
    const parts: Buffer[] = []
    let total = 0
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, total)
      if (n === 0) return null
      const nl = chunk.subarray(0, n).indexOf(0x0a)
      if (nl !== -1) {
        parts.push(Buffer.from(chunk.subarray(0, nl)))
        return Buffer.concat(parts).toString('utf8')
      }
      parts.push(Buffer.from(chunk.subarray(0, n)))
      total += n
      if (total > MAX_FIRST_LINE) return null
    }
  } finally {
    closeSync(fd)
  }
}

function candidates(home: string, since: number): CodexSessionMeta[] {
  const found: CodexSessionMeta[] = []
  for (const dir of dayFolders(home, since)) {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue
      const file = join(dir, name)
      try {
        if (statSync(file).mtimeMs < since - 2000) continue
        const line = readFirstLine(file)
        const meta = line ? parseCodexSessionMeta(line) : null
        if (meta) found.push(meta)
      } catch {
        // The file may be mid-write or gone; the next poll tries again.
      }
    }
  }
  return found
}

/** IDs found in this run, so two sessions in one folder never claim the same file. */
const claimed = new Set<string>()

export function watchCodexSession(
  sessionId: string,
  launch: { cwd: string; startedAt: number; taken: string[]; home?: string },
  onFound: (vendorSessionId: string) => void,
): void {
  stopWatchingCodexSession(sessionId)
  const watch: Watch = {
    home: launch.home || codexHome(),
    cwd: launch.cwd,
    startedAt: launch.startedAt,
    taken: new Set(launch.taken),
    timer: setInterval(() => {
      let match: CodexSessionMeta | null = null
      try {
        const taken = new Set([...watch.taken, ...claimed])
        match = timed("looking for a Codex session's conversation", () => pickCodexSession(candidates(watch.home, watch.startedAt), watch, taken, process.platform))
      } catch {
        return
      }
      if (!match) return
      claimed.add(match.id)
      stopWatchingCodexSession(sessionId)
      onFound(match.id)
    }, POLL_MS),
  }
  watches.set(sessionId, watch)
}

export function stopWatchingCodexSession(sessionId: string): void {
  const w = watches.get(sessionId)
  if (!w) return
  clearInterval(w.timer)
  watches.delete(sessionId)
}

export function stopAllCodexWatches(): void {
  for (const id of [...watches.keys()]) stopWatchingCodexSession(id)
}
