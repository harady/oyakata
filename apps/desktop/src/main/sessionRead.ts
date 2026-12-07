// `oyakata session read`: the latest turns of a session's conversation, read from the file its
// agent keeps it in (Claude Code's transcript, Codex's rollout, Grok Build's and Antigravity's files), as the History tab reads past ones.
// Only its end is read. The session need not be running, and reading never starts it. Also the last
// answer a report carries (`oyakata session new --report`).

import { open } from 'node:fs/promises'
import { lastAnswerOf, latestTurnsOf, SESSION_READ_TURN_CHARS, sessionReadRefusal, sessionReadText, type CliReply, type PastTurn, type Session, type SessionStatus } from '@oyakata/core'
import { sessionConversationFile } from './sessionConversationFile.ts'

/** How much of the end of a conversation's file is read: enough for its latest turns past long tool output. */
const READ_BYTES = 1024 * 1024

/** The latest `last` turns of a session's conversation; null when its file is not found or cannot be read. */
async function readTurns(session: Session, last: number): Promise<PastTurn[] | null> {
  const found = sessionConversationFile(session)
  if (!found) return null
  const { vendor, file } = found
  try {
    const handle = await open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(READ_BYTES, size)
      const buf = Buffer.alloc(n)
      const { bytesRead } = await handle.read(buf, 0, n, size - n)
      return latestTurnsOf(vendor, buf.subarray(0, bytesRead).toString('utf8'), n >= size, last, SESSION_READ_TURN_CHARS)
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** The latest `last` turns of a session's conversation (one `sessionReadRefusal` let be), as the command prints them. */
export async function readSession(session: Session, status: SessionStatus | undefined, last: number): Promise<CliReply> {
  const turns = await readTurns(session, last)
  if (!turns) return { ok: false, message: `oyakata: the conversation of "${session.title}" could not be found or read` }
  return { ok: true, message: sessionReadText(session, status, turns) }
}

/** A session's last answer, if its conversation can be read and ends with one. */
export async function lastAnswer(session: Session): Promise<string | undefined> {
  if (sessionReadRefusal(session)) return undefined
  const turns = await readTurns(session, 1)
  return turns ? lastAnswerOf(turns) : undefined
}
