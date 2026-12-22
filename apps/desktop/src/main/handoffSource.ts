// The conversation a handoff is written from, for a session whose agent the chat view does not read
// (Claude Code's and Codex's the page reads itself; see handoff.tsx). A chat run over ACP has its
// conversation here as it runs, with its tool calls; else Grok Build's and Antigravity's own files
// keep what was said, read as `oyakata session read` reads them (sessionRead.ts).

import { open } from 'node:fs/promises'
import { isValidVendorSessionId, latestTurnsOf, pastTurnItems, type ChatItem, type Session } from '@oyakata/core'
import { sessionConversationFile } from './sessionConversationFile.ts'

/** How much of the end of a file is read: as much as of Claude Code's and Codex's (chatRead.ts). */
const READ_BYTES = 16 * 1024 * 1024
/** At most this many turns, each this long: the brief keeps the first request and the latest that fit. */
const TURNS = 400
const TURN_CHARS = 3_000

/** `live`: the conversation of the session's chat run over ACP, while it runs (acpChatItems). */
export async function handoffSource(session: Session, live: readonly ChatItem[] | null): Promise<{ items: ChatItem[]; path: string | null }> {
  // Found by its own ID only: a folder's latest conversation may be another's, and the brief tells
  // the receiving agent to read the file it names.
  const byId = (session.vendor === 'grok' || session.vendor === 'antigravity') && isValidVendorSessionId(session.vendorSessionId)
  const found = byId ? sessionConversationFile(session) : null
  const path = found?.file ?? null
  if (live?.length) return { items: [...live], path }
  if (!found) return { items: [], path: null }
  const handle = await open(found.file, 'r')
  try {
    const size = (await handle.stat()).size
    const n = Math.min(READ_BYTES, size)
    const buf = Buffer.alloc(n)
    const { bytesRead } = await handle.read(buf, 0, n, size - n)
    const turns = latestTurnsOf(found.vendor, buf.subarray(0, bytesRead).toString('utf8'), n >= size, TURNS, TURN_CHARS)
    return { items: pastTurnItems(turns), path }
  } finally {
    await handle.close()
  }
}
