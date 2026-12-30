// An outline of a conversation's file, turn by turn (see shared/chatOutline.ts), made in the chat
// worker for a chat that has read only part of a long conversation, to tell how long the rest would
// be. The file is read once, a piece at a time (the worker's other work goes on between pieces),
// and only the lines that can hold a question or a reply are parsed, found by what they have as
// written: in a long conversation most of the file is the output of commands and the pictures they
// gave, which a finished turn folds into one row. What was read is kept, for the same file, and
// only what was written since is read the next time.

import { textWidth, type ChatOutline } from '../shared/chatOutline.ts'
import { ownMessage } from '../shared/messageRail.ts'
import { conversationFile, entriesOfLine, openConversation, type ChatVendor } from './chatRead.ts'
import type { ConversationParts } from './conversationParts.ts'

/** How much of the file is read at a time; other work goes on between pieces. */
const PIECE = 16 * 1024 * 1024
/** A line longer than this (a picture, most often) is not parsed: what it starts with says what it is. */
const PARSED_MAX = 1024 * 1024
/** How much of the start of a line says what it is. */
const HEAD = 2048
/** The files whose outlines are kept. */
const KEPT = 8

/** What the lines that can be a question or a reply have, as the vendor writes them. */
const MARKS: Record<ChatVendor, Buffer[]> = {
  // A message sent while the agent was working is written as a queued command.
  claude: [Buffer.from('"type":"text"'), Buffer.from('"role":"user","content":"'), Buffer.from('"type":"queued_command"')],
  codex: [Buffer.from('"type":"message"')],
}

const has = (head: Buffer, words: Buffer[]) => words.every((w) => head.indexOf(w) !== -1)
const hasNone = (head: Buffer, words: Buffer[]) => words.every((w) => head.indexOf(w) === -1)
const words = (...list: string[]) => list.map((w) => Buffer.from(w))
const CLAUDE_USER = words('"type":"user"')
const CLAUDE_NOT_ASKED = words('tool_result', 'api-request')
const CODEX_USER = words('"role":"user"', '"type":"message"')

/** A line that starts as a question does (its text may come after a picture, or be too long to parse). */
const QUESTION_HEAD: Record<ChatVendor, (head: Buffer) => boolean> = {
  claude: (head) => has(head, CLAUDE_USER) && hasNone(head, CLAUDE_NOT_ASKED),
  codex: (head) => has(head, CODEX_USER),
}

interface Outlining {
  outline: ChatOutline
  /** Each turn's replies: all but its last are folded with its steps. */
  replies: number[]
  /** Being read further. */
  reading: Promise<ChatOutline | null> | null
}

const kept = new Map<string, Outlining>()

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

function fresh(): Outlining {
  return {
    outline: { size: 0, at: [], ownTurns: [], ownHeads: '', ask: [], askBreaks: [], pictures: [], steps: [], reply: [], replyBreaks: [], replyAt: [] },
    replies: [],
    reading: null,
  }
}

function startTurn(o: Outlining, at: number, ask: number, askBreaks: number, pictures: number, head: string | null): void {
  const t = o.outline
  t.at.push(at)
  if (head !== null) {
    // What ownMessage gives has no line breaks.
    t.ownHeads += t.ownTurns.length ? `\n${head}` : head
    t.ownTurns.push(t.at.length - 1)
  }
  t.ask.push(ask)
  t.askBreaks.push(askBreaks)
  t.pictures.push(pictures)
  t.steps.push(0)
  t.reply.push(-1)
  t.replyBreaks.push(0)
  t.replyAt.push(-1)
  o.replies.push(0)
}

/** The turn things are added to: one for what comes before the first question, at the start. */
function lastTurn(o: Outlining): number {
  if (!o.outline.at.length) startTurn(o, 0, -1, 0, 0, null)
  return o.outline.at.length - 1
}

/** Other lines in the turn (calls, their results): it has steps. Before the first question, nothing shows them. */
function noteOther(o: Outlining): void {
  if (o.outline.at.length) o.outline.steps[o.outline.at.length - 1] = 1
}

function noteReply(o: Outlining, text: string, at: number): void {
  const i = lastTurn(o)
  const { width, breaks } = textWidth(text)
  // An earlier reply of the turn is folded with its steps.
  if (++o.replies[i]! > 1) o.outline.steps[i] = 1
  o.outline.reply[i] = width
  o.outline.replyBreaks[i] = breaks
  o.outline.replyAt[i] = at
}

/** A line too long to parse (see PARSED_MAX), by its start: a question with a picture, or the result of a call that gave one. */
function noteLong(o: Outlining, vendor: ChatVendor, head: Buffer, at: number): void {
  if (QUESTION_HEAD[vendor](head)) startTurn(o, at, 0, 0, 1, '')
  else noteOther(o)
}

/** Adds what the whole lines of `data`, at `base` in the file, have to the outline. */
function outlineLines(o: Outlining, vendor: ChatVendor, data: Buffer, base: number): void {
  const marks = MARKS[vendor]
  for (let start = 0, end = data.indexOf(0x0a); end !== -1; start = end + 1, end = data.indexOf(0x0a, start)) {
    // What a line is, the vendor writes at its start: a long one is the output of a call, or a picture.
    const head = data.subarray(start, Math.min(end, start + HEAD))
    if (end - start > PARSED_MAX) {
      noteLong(o, vendor, head, base + start)
      continue
    }
    if (!QUESTION_HEAD[vendor](head) && !marks.some((m) => head.indexOf(m) !== -1)) {
      noteOther(o)
      continue
    }
    for (const e of entriesOfLine(vendor, data.subarray(start, end).toString('utf8'), base + start)) {
      if (e.kind === 'user') {
        const { width, breaks } = textWidth(e.text)
        startTurn(o, base + start, width, breaks, e.images.length, ownMessage(e.text))
      } else if (e.kind === 'text' && !e.update) noteReply(o, e.text, base + start)
      else if (e.kind === 'text' || e.kind === 'tool' || e.kind === 'tool-result') noteOther(o)
    }
  }
}

async function readOn(o: Outlining, vendor: ChatVendor, path: string, pieceSize: number): Promise<ChatOutline | null> {
  let file: ConversationParts
  try {
    file = openConversation(vendor, path)
  } catch {
    return null
  }
  try {
    const size = file.size
    // Shortened (replaced): read again from its start.
    if (size < o.outline.size) Object.assign(o, fresh(), { reading: o.reading })
    // A line not ended at the end of a piece: what came of it so far, or, past what is parsed, its start.
    let rest: Buffer | null = null
    let longHead: Buffer | null = null
    // Read into the same piece each time (what is kept of it is copied).
    const piece = Buffer.allocUnsafe(Math.min(pieceSize, size - o.outline.size))
    for (let pos = o.outline.size; pos < size; ) {
      const read = file.readInto(piece, Math.min(piece.length, size - pos), pos)
      if (!read) break
      const data = piece.subarray(0, read)
      let from = 0
      if (rest || longHead) {
        const nl = data.indexOf(0x0a)
        if (nl === -1) {
          if (rest && rest.length + read <= PARSED_MAX) rest = Buffer.concat([rest, data])
          else if (rest) {
            longHead = Buffer.concat([rest.subarray(0, HEAD), data.subarray(0, HEAD)]).subarray(0, HEAD)
            rest = null
          }
          pos += read
          await nextTurn()
          continue
        }
        // It ends in this piece.
        if (rest && rest.length + nl <= PARSED_MAX) outlineLines(o, vendor, Buffer.concat([rest, data.subarray(0, nl + 1)]), o.outline.size)
        else noteLong(o, vendor, longHead ?? Buffer.concat([rest!.subarray(0, HEAD), data.subarray(0, HEAD)]).subarray(0, HEAD), o.outline.size)
        rest = longHead = null
        from = nl + 1
        o.outline.size = pos + from
      }
      const last = data.lastIndexOf(0x0a)
      if (last >= from) {
        outlineLines(o, vendor, data.subarray(from, last + 1), pos + from)
        from = last + 1
        o.outline.size = pos + from
      }
      const tail = data.subarray(from)
      if (tail.length > PARSED_MAX) longHead = Buffer.from(tail.subarray(0, HEAD))
      else if (tail.length) rest = Buffer.from(tail)
      pos += read
      await nextTurn()
    }
    return o.outline
  } finally {
    file.close()
  }
}

/**
 * An outline of a conversation (see shared/chatOutline.ts), read to the end of its file's last
 * whole line; null when the file is not there. Kept for the file, and read on from there next time.
 */
export async function outlineConversation(vendor: ChatVendor, vendorSessionId: string): Promise<ChatOutline | null> {
  const path = conversationFile(vendor, vendorSessionId)
  return path ? outlineFile(vendor, path) : null
}

/** The outline of a conversation's file (see outlineConversation), read `pieceSize` bytes at a time. */
export async function outlineFile(vendor: ChatVendor, path: string, pieceSize = PIECE): Promise<ChatOutline | null> {
  let o = kept.get(path)
  if (o) kept.delete(path)
  else o = fresh()
  // Last used last: the one used longest ago goes first.
  kept.set(path, o)
  for (const old of kept.keys()) {
    if (kept.size <= KEPT) break
    kept.delete(old)
  }
  // Being read: once that is done, on from where it got to.
  while (o.reading) await o.reading
  const outlining = o
  outlining.reading = readOn(outlining, vendor, path, pieceSize).finally(() => {
    outlining.reading = null
  })
  return outlining.reading
}
