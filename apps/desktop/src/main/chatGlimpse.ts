// What turns of a long conversation show first and last: the question and the last reply, read by
// where their lines start (as the outline told, see chatOutline.ts), and nothing between them. The
// calls between, with their output, are most of the file, and a finished turn folds them into one
// row: without them, hundreds of turns are read in the time one part of the conversation takes
// (readPart in chatRead.ts), so a chat can show every turn its scrollbar's thumb is dragged past.

import type { ChatEntry } from '@oyakata/core'
import { entriesOfLine, withFile, type ChatVendor } from './chatRead.ts'
import type { ConversationParts } from './conversationParts.ts'

/** Where a turn's question and its last reply start in the file; -1: it has none. */
export type TurnLines = [question: number, reply: number]

/** How much of a line is read first: most are shorter. */
const FIRST_READ = 16 * 1024
/** A line longer than this is left out: the part it is in is read when the chat goes there. */
const LINE_MAX = 16 * 1024 * 1024
/** A question or a reply with more text than this is left out too: it would take the room of hundreds of others. */
const TEXT_MAX = 200_000
/** In a line longer than this, the pictures' data is left out before it is parsed. */
const PICTURES_OVER = 64 * 1024
/** What a picture's data comes after, as the vendors write it. */
const PICTURE_MARKS = [Buffer.from('"data":"'), Buffer.from(';base64,')]
const QUOTE = 0x22

/** The line that starts at `at`, without its end; null when it is not whole, or too long. */
function lineAt(file: ConversationParts, at: number, size: number): Buffer | null {
  for (let length = FIRST_READ; ; length *= 8) {
    const data = file.read(at, Math.min(length, size - at, LINE_MAX))
    const end = data.indexOf(0x0a)
    if (end !== -1) return data.subarray(0, end)
    if (data.length < length) return null
  }
}

/** The line with the data of the pictures in it left out (each is then an empty string). */
export function withoutPictures(line: Buffer): Buffer {
  const pieces: Buffer[] = []
  let from = 0
  const next = PICTURE_MARKS.map((mark) => line.indexOf(mark))
  for (;;) {
    let first = -1
    next.forEach((at, i) => {
      if (at !== -1 && (first === -1 || at < next[first]!)) first = i
    })
    if (first === -1) break
    const start = next[first]! + PICTURE_MARKS[first]!.length
    const end = line.indexOf(QUOTE, start)
    if (end === -1) break
    // A short one is not a picture's: what someone wrote about such data.
    if (end - start > 1024) {
      pieces.push(line.subarray(from, start))
      from = end
    }
    next.forEach((at, i) => {
      if (at !== -1 && at < end) next[i] = line.indexOf(PICTURE_MARKS[i]!, end)
    })
  }
  return pieces.length ? Buffer.concat([...pieces, line.subarray(from)]) : line
}

/** The question and the last reply of each of `turns`, those that could be read; null when the file is not there. */
export function readGlimpses(vendor: ChatVendor, vendorSessionId: string, turns: readonly TurnLines[]): ChatEntry[][] | null {
  return withFile(vendor, vendorSessionId, (file, size) => {
    const said = (at: number, kind: 'user' | 'text'): ChatEntry[] => {
      if (at < 0 || at >= size) return []
      const line = lineAt(file, at, size)
      if (!line) return []
      const entries = entriesOfLine(vendor, (line.length > PICTURES_OVER ? withoutPictures(line) : line).toString('utf8'), at).filter((e) => e.kind === kind)
      // The outline's turn starts at its line's last question, and shows its last reply.
      const entry = entries.at(-1)
      if (!entry || ((entry.kind === 'user' || entry.kind === 'text') && entry.text.length > TEXT_MAX)) return []
      return [entry.kind === 'user' ? { ...entry, images: [] } : entry]
    }
    return turns.map(([question, reply]) => [...said(question, 'user'), ...said(reply, 'text')])
  })
}
