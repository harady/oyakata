// A subagent's own conversation, read for the sidebar's row of it: where Claude Code keeps it is told
// by the hook that says it started (beside the session's conversation, see core's subagents), so
// only a path that came from there is ever read, never one a window names.

import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { isNetworkPath, latestTurnsOf, subagentRecordPath, type PastTurn } from '@oyakata/core'

const records = new Map<string, string>()
/** How many subagents' records are remembered: the newest. */
const REMEMBERED = 200
/** The end of a record that is read: what a turn or two of a long one comes to. */
const TAIL_BYTES = 512 * 1024
const TURNS = 60
const TURN_CHARS = 4000

/** A subagent that started, and where its conversation is kept. */
export function noteSubagentRecord(sessionId: string, agentId: string, transcriptPath: string): void {
  // Another computer's files are never looked at.
  const path = isAbsolute(transcriptPath) && !isNetworkPath(transcriptPath) ? subagentRecordPath(transcriptPath, agentId) : null
  if (!path) return
  const key = `${sessionId}\n${agentId}`
  records.delete(key)
  records.set(key, path)
  if (records.size > REMEMBERED) records.delete(records.keys().next().value!)
}

/** What a subagent was asked and answered, the latest turns of it; null when it cannot be read. */
export async function subagentTurns(sessionId: unknown, agentId: unknown): Promise<PastTurn[] | null> {
  if (typeof sessionId !== 'string' || typeof agentId !== 'string') return null
  const path = records.get(`${sessionId}\n${agentId}`)
  if (!path) return null
  try {
    const handle = await open(path, 'r')
    try {
      const size = (await handle.stat()).size
      const bytes = Math.min(TAIL_BYTES, size)
      const buffer = Buffer.alloc(bytes)
      await handle.read(buffer, 0, bytes, size - bytes)
      return latestTurnsOf('claude', buffer.toString('utf8'), bytes === size, TURNS, TURN_CHARS)
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
