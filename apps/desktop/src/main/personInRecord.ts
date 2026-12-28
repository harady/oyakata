// When a person last typed in a session's conversation, as its record on this computer says: for one
// the app had not been watching (see Session.personGuess).

import { open } from 'node:fs/promises'
import { recordedPersonAt, type Session } from '@oyakata/core'
import { sessionConversationFile } from './sessionConversationFile.ts'

/** How much of the end of a record is read: a person's words farther back than this are not looked for. */
const TAIL_BYTES = 8 * 1024 * 1024

/** The time, 0 when the whole record holds no words of a person's, undefined when it cannot be said. */
export async function personInRecord(session: Session): Promise<number | undefined> {
  try {
    const file = sessionConversationFile(session)?.file
    if (!file) return
    const handle = await open(file, 'r')
    try {
      const { size } = await handle.stat()
      const start = Math.max(0, size - TAIL_BYTES)
      const buffer = Buffer.alloc(size - start)
      await handle.read(buffer, 0, buffer.length, start)
      const at = recordedPersonAt(buffer.toString('utf8').split('\n'))
      return at === undefined ? (start === 0 ? 0 : undefined) : (at ?? undefined)
    } finally {
      await handle.close()
    }
  } catch {
    return
  }
}
