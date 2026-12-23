// A subagent the agent stopped (or that failed) sends no `SubagentStop` hook; the agent is told
// of it in its own conversation record instead, as a `<task-notification>` naming the subagent.
// This reads what is added to that record after a subagent started, and says which ones ended.

import { AddedLines } from './addedLines.ts'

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

export class SubagentEnds {
  private readonly added: AddedLines

  /** Reading starts from the end of the record as it is now: what ended before is not asked about. */
  constructor(path: string) {
    this.added = new AddedLines(path)
  }

  get path(): string {
    return this.added.path
  }

  /** The subagent IDs that ended since the last call. */
  take(): string[] {
    return this.added.take().flatMap(endedTaskIds)
  }
}
