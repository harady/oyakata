// `oyakata session read`: the latest turns of a session's conversation, read from the file its
// agent keeps it in (Claude Code's transcript, Codex's rollout), as the History tab reads past ones.
// Only its end is read. The session need not be running, and reading never starts it.

import { open } from 'node:fs/promises'
import { latestTurnsOf, SESSION_READ_TURN_CHARS, sessionReadText, type CliReply, type Session, type SessionStatus } from '@oyakata/core'
import { conversationFile } from './chatWatch'

/** How much of the end of a conversation's file is read: enough for its latest turns past long tool output. */
const READ_BYTES = 1024 * 1024

/** The latest `last` turns of a session's conversation (one `sessionReadRefusal` let be), as the command prints them. */
export async function readSession(session: Session, status: SessionStatus | undefined, last: number): Promise<CliReply> {
  const vendor = session.vendor === 'codex' ? 'codex' : 'claude'
  const file = conversationFile(vendor, session.vendorSessionId ?? '')
  if (!file) return { ok: false, message: `oyakata: the conversation of "${session.title}" is not found` }
  try {
    const handle = await open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(READ_BYTES, size)
      const buf = Buffer.alloc(n)
      const { bytesRead } = await handle.read(buf, 0, n, size - n)
      const turns = latestTurnsOf(vendor, buf.subarray(0, bytesRead).toString('utf8'), n >= size, last, SESSION_READ_TURN_CHARS)
      return { ok: true, message: sessionReadText(session, status, turns) }
    } finally {
      await handle.close()
    }
  } catch {
    return { ok: false, message: `oyakata: the conversation of "${session.title}" could not be read` }
  }
}
