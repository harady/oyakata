// `oyakata session read`: the latest turns of a session's conversation, read from the file its
// agent keeps it in (Claude Code's transcript, Codex's rollout, Grok Build's and Antigravity's files), as the History tab reads past ones.
// Only its end is read. The session need not be running, and reading never starts it. Also the last
// answer a report carries (`oyakata session new --report`).

import { statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { lastAnswerOf, latestTurnsOf, SESSION_READ_TURN_CHARS, sessionReadRefusal, sessionReadText, type CliReply, type PastTurn, type Session, type SessionStatus } from '@oyakata/core'
import { sessionConversationFile } from './sessionConversationFile.ts'

/** How much of the end of a conversation's file is read: enough for its latest turns past long tool output. */
const READ_BYTES = 1024 * 1024
/** How much to read for an answer that later turns have followed. */
const EARLIER_BYTES = 8 * 1024 * 1024

/** The latest `last` turns of a session's conversation; null when its file is not found or cannot be read. */
async function readTurns(session: Session, last: number, since?: { file?: string; size: number }, until?: number): Promise<PastTurn[] | null> {
  const found = sessionConversationFile(session)
  if (!found) return null
  const { vendor, file } = found
  try {
    const handle = await open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const start = since && since.file === file && since.size <= size ? since.size : 0
      const n = Math.min(until === undefined ? READ_BYTES : EARLIER_BYTES, size - start)
      const buf = Buffer.alloc(n)
      const { bytesRead } = await handle.read(buf, 0, n, size - n)
      return latestTurnsOf(vendor, buf.subarray(0, bytesRead).toString('utf8'), n >= size - start, last, since ? READ_BYTES : SESSION_READ_TURN_CHARS, until)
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

/**
 * A session's last answer, if its conversation can be read and ends with one. With `until`, the one
 * it ended with at that time, or the latest if that is no longer within reach.
 */
export async function lastAnswer(session: Session, until?: number): Promise<string | undefined> {
  if (sessionReadRefusal(session)) return undefined
  const turns = await readTurns(session, 1, undefined, until)
  const answer = turns ? lastAnswerOf(turns) : undefined
  return answer === undefined && until !== undefined ? lastAnswer(session) : answer
}

/** Bind a wait to new transcript records, even if the last turn before delivery had an answer. */
export function newAnswerReader(session: Session, current: () => Session | undefined): () => Promise<CliReply> {
  let since: { file?: string; size: number }
  try {
    const file = sessionConversationFile(session)?.file
    since = { file, size: file ? (statSync(file, { throwIfNoEntry: false })?.size ?? 0) : 0 }
  } catch {
    return async () => ({ ok: false, message: 'oyakata: could not open the receiving conversation' })
  }
  let reading: Promise<CliReply> | undefined
  const read = async (): Promise<CliReply> => {
    const receiver = current()
    if (receiver) {
      const refusal = sessionReadRefusal(receiver)
      if (refusal) return { ok: false, message: refusal }
    }
    const turns = receiver && await readTurns(receiver, 1, since)
    const answer = turns && lastAnswerOf(turns)
    return answer ? { ok: true, message: answer } : { ok: false, message: 'oyakata: no readable final answer for the receiving turn' }
  }
  return () => reading ??= read()
}
