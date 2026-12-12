// The title Claude Code gives a conversation (it writes it into the conversation's file as an
// `ai-title` line), so a tab can take it as its name instead of the first words of the first message.
// Only the end of the file is read, once a turn has ended: no timer, no model asked, nothing started.

import { open } from 'node:fs/promises'
import { isValidVendorSessionId, pastTail } from '@oyakata/core'
import { conversationFile } from './chatRead.ts'

/** Titles are written near the end of the file, as the History tab finds them. */
const TAIL = 64 * 1024

/** The title of a Claude Code conversation: the name given with `/rename` if any, else the one Claude Code made. Null when there is none. */
export async function claudeAiTitle(vendorSessionId: unknown): Promise<string | null> {
  if (typeof vendorSessionId !== 'string' || !isValidVendorSessionId(vendorSessionId)) return null
  const file = conversationFile('claude', vendorSessionId)
  if (!file) return null
  try {
    const handle = await open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(TAIL, size)
      const buf = Buffer.alloc(n)
      const { bytesRead } = await handle.read(buf, 0, n, size - n)
      return pastTail('claude', buf.subarray(0, bytesRead).toString('utf8'), n >= size).title || null
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
