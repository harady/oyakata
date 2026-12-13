// A subagent the agent stopped (or that failed) sends no `SubagentStop` hook; the agent is told
// of it in its own conversation record instead, as a `<task-notification>` naming the subagent.
// This reads what is added to that record after a subagent started, and says which ones ended.

import { closeSync, openSync, readSync, statSync } from 'node:fs'

const READ_AT_ONCE = 4 * 1024 * 1024
const LONGEST_LINE = 16 * 1024 * 1024
const ENDED = new Set(['completed', 'failed', 'killed', 'stopped'])

/** The subagent IDs a line of the record says have ended; none for any other line. */
export function endedTaskIds(line: string): string[] {
  if (!line.includes('<task-notification>')) return []
  const ids: string[] = []
  for (const m of line.matchAll(/<task-id>([A-Za-z0-9_-]{1,100})<\/task-id>[\s\S]*?<status>([a-z]+)<\/status>/g)) {
    if (ENDED.has(m[2]!)) ids.push(m[1]!)
  }
  return ids
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

export class SubagentEnds {
  readonly path: string
  private offset = 0
  private rest = ''

  /** Reading starts from the end of the record as it is now: what ended before is not asked about. */
  constructor(path: string) {
    this.path = path
    this.offset = sizeOf(path)
  }

  /** The subagent IDs that ended since the last call. */
  take(): string[] {
    const size = sizeOf(this.path)
    if (size < this.offset) {
      this.offset = 0
      this.rest = ''
    }
    if (size === this.offset) return []
    const length = Math.min(size - this.offset, READ_AT_ONCE)
    const buffer = Buffer.alloc(length)
    let fd: number | null = null
    try {
      fd = openSync(this.path, 'r')
      const got = readSync(fd, buffer, 0, length, this.offset)
      this.offset += got
      const lines = (this.rest + buffer.subarray(0, got).toString('utf8')).split('\n')
      this.rest = lines.pop() ?? ''
      if (this.rest.length > LONGEST_LINE) this.rest = ''
      return lines.flatMap(endedTaskIds)
    } catch {
      return []
    } finally {
      if (fd !== null) closeSync(fd)
    }
  }
}
