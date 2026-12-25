// Finding a query in the parts of a conversation's file that the chat has not read (its find,
// Ctrl+F, looks in what it has read itself; see chatFindText.ts). Done in the chat worker, a piece
// of the file at a time, so that the worker's other work (following the chats) goes on meanwhile,
// and a search that a newer one replaced stops. Only the lines that have the query's longest word
// as they are written are parsed.

import type { ChatEntry, ChatText, ChatUser } from '@oyakata/core'
import { createHash } from 'node:crypto'
import type { ChatFound, HistoryLine } from '../shared/api'
import { countMatches, findPattern, findText, rawWordOf, type ChatFindHit } from '../shared/chatFindText.ts'
import { conversationFile, entriesOfLine, openConversation, type ChatVendor } from './chatRead.ts'
import type { ConversationParts } from './conversationParts.ts'

/** How much of the file is looked in at a time; other work goes on between pieces. */
const PIECE = 16 * 1024 * 1024

/** Part of a conversation's file, from where a line starts to where one starts (null: its end). */
export type ChatRange = [start: number, end: number | null]

export type ChatSearchArea = readonly ChatRange[] | HistoryLine

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

/** A message or a reply, as find looks in them (a revision is the item it changes). */
function findable(e: ChatEntry): ChatUser | ChatText | null {
  const item = e.kind === 'revision' ? e.item : e
  return item.kind === 'user' || item.kind === 'text' ? item : null
}

/** Where the lines of `data` (whole lines) that have `word` in them start; every line's when there is no word. */
function linesWith(data: Buffer, word: string): number[] {
  const starts: number[] = []
  if (!word) {
    for (let at = 0; at < data.length; ) {
      starts.push(at)
      const end = data.indexOf(0x0a, at)
      if (end === -1) break
      at = end + 1
    }
    return starts
  }
  // A word without letters of two cases (most Japanese) is looked for as its bytes, which is fast.
  if (word.toLowerCase() === word.toUpperCase()) {
    const needle = Buffer.from(word)
    for (let hit = data.indexOf(needle); hit !== -1; ) {
      starts.push(data.lastIndexOf(0x0a, hit) + 1)
      const end = data.indexOf(0x0a, hit)
      hit = end === -1 ? -1 : data.indexOf(needle, end + 1)
    }
    return starts
  }
  const text = data.toString('utf8')
  const pattern = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  // Where in the bytes the text up to `char` ends, counted on from the last match.
  let char = 0
  let byte = 0
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    byte += Buffer.byteLength(text.slice(char, m.index))
    char = m.index
    starts.push(data.lastIndexOf(0x0a, byte) + 1)
    const end = text.indexOf('\n', m.index)
    if (end === -1) break
    pattern.lastIndex = end + 1
  }
  return starts
}

/**
 * The messages and replies in `ranges` of a conversation's file that `query` is in, as find counts
 * (see chatFindText.ts), in the file's order. Null when the file is not there, or when `wanted` says
 * the search is no longer wanted (looked at between pieces).
 */
export async function findInConversation(
  vendor: ChatVendor,
  vendorSessionId: string,
  query: string,
  ranges: ChatSearchArea,
  wanted: () => boolean,
): Promise<ChatFound | null> {
  if (!query.trim()) return { hits: [] }
  const path = conversationFile(vendor, vendorSessionId)
  if (!path) return null
  let file: ConversationParts
  try {
    file = openConversation(vendor, path)
  } catch {
    return null
  }
  try {
    const pattern = findPattern(query)
    const word = rawWordOf(query)
    // By message: a revision changes the count of one found before, where it was.
    const hits = new Map<string, ChatFindHit>()
    const lookIn = (data: Buffer, base: number) => {
      for (const start of linesWith(data, word)) {
        const end = data.indexOf(0x0a, start)
        const at = base + start
        for (const e of entriesOfLine(vendor, data.subarray(start, end < 0 ? data.length : end).toString('utf8'), at)) {
          const item = findable(e)
          if (!item) continue
          const count = countMatches(findText(item), pattern)
          const was = hits.get(item.id)
          if (was) was.count = count
          else if (count) hits.set(item.id, { at, id: item.id, count })
        }
      }
    }
    // Resolve a History excerpt against the current conversation, never a path supplied by the page.
    // Appending is fine. A moved, shorter or rewritten record cannot identify the old message.
    if ('digest' in ranges) {
      const { at, length, size, digest } = ranges
      if (path !== ranges.file || file.size - file.ownStart < size) return null
      const bytes = Buffer.alloc(length)
      const start = file.ownStart + at
      if (file.readInto(bytes, length, start) !== length || createHash('sha256').update(bytes).digest('hex') !== digest) return null
      lookIn(bytes, start)
      return { hits: [...hits.values()].filter((h) => h.count > 0) }
    }
    for (const [start, end] of ranges) {
      const stop = Math.min(end ?? Infinity, file.size)
      let pos = start
      // Where the bytes not looked in yet (`rest`, the start of a line read in part) start.
      let lineAt = start
      let rest = Buffer.alloc(0)
      while (pos < stop) {
        const piece = Buffer.alloc(Math.min(PIECE, stop - pos))
        const read = file.readInto(piece, piece.length, pos)
        if (!read) break
        pos += read
        const data = rest.length ? Buffer.concat([rest, piece.subarray(0, read)]) : piece.subarray(0, read)
        const whole = data.lastIndexOf(0x0a) + 1
        if (whole) lookIn(data.subarray(0, whole), lineAt)
        lineAt += whole
        rest = Buffer.from(data.subarray(whole))
        await nextTurn()
        if (!wanted()) return null
      }
    }
    return { hits: [...hits.values()].filter((h) => h.count > 0) }
  } finally {
    file.close()
  }
}
