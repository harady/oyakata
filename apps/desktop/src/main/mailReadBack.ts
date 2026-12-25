// A mid-turn handoff can succeed just before the agent exits without reading it.
// Only the agent's own record, from just before that handoff, can settle it.
import { statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { isOverSsh, type MailCheck, type Session } from '@oyakata/core'
import { conversationFile, entriesOfLine } from './chatRead.ts'

function localFile(session: Session) {
  const { vendor, vendorSessionId } = session
  if (!vendorSessionId || (vendor !== 'claude' && vendor !== 'codex') || isOverSsh(session.cwd)) return
  const file = conversationFile(vendor, vendorSessionId)
  if (file) return { file, conversation: vendorSessionId, vendor } as const
}

export function mailPosition(session: Session) {
  try {
    const here = localFile(session)
    if (here) return { conversation: here.conversation, offset: statSync(here.file).size }
  } catch {
    // Delivery never depends on being able to check it later.
  }
}

/** An unavailable, truncated or incomplete record says nothing about delivery. */
export async function missingMail(session: Session, checks: readonly MailCheck[]): Promise<MailCheck[]> {
  try {
    const here = localFile(session)
    if (!here) return []
    const own = checks.filter((m) => m.to === session.id && m.conversation === here.conversation)
    if (!own.length) return []
    return await missingIn(here.file, here.vendor, own)
  } catch {
    return []
  }
}

export async function missingIn(file: string, vendor: 'claude' | 'codex', checks: readonly MailCheck[]): Promise<MailCheck[]> {
  const start = Math.min(...checks.map((m) => m.offset))
  const handle = await open(file, 'r')
  try {
    const size = (await handle.stat()).size
    if (checks.some((m) => m.offset > size) || size - start > 8 * 1024 * 1024) return []
    const bytes = Buffer.alloc(size - start)
    if (bytes.length && ((await handle.read(bytes, 0, bytes.length, start)).bytesRead !== bytes.length || bytes.at(-1) !== 10)) return []
    // Compare the entire envelope and body. The first line alone is the same for every
    // message from a sender. Consume each occurrence once, including in a bundle.
    const left = [...checks]
    let offset = start
    for (const line of bytes.toString('utf8').split('\n')) {
      if (line.trim()) {
        JSON.parse(line)
        for (const entry of entriesOfLine(vendor, line, offset)) {
          if (entry.kind !== 'user') continue
          let text = '\n' + entry.text.replaceAll('\r\n', '\n').trim() + '\n'
          for (const m of [...left]) {
            const words = '\n' + m.text.replaceAll('\r\n', '\n').trim() + '\n'
            if (offset < m.offset || !text.includes(words)) continue
            text = text.replace(words, '\n')
            left.splice(left.indexOf(m), 1)
          }
        }
      }
      offset += Buffer.byteLength(line) + 1
    }
    return left
  } finally {
    await handle.close()
  }
}
