// What each turn of a long conversation's parts not read shows first and last (its question and its
// last reply), for the chat to show as its scrollbar's thumb is dragged through them (chatPeek.tsx).
// Read while the thumb is held, some turns at a time, those nearest the thumb first: all of a few
// hundred megabytes are here in a moment, where reading the parts themselves took longer than the
// thumb stayed in them. Of a conversation with more text than is kept, the turns farthest from the
// thumb give way to those near it.

import { reduceChat, type ChatEntry, type ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline.ts'

/** Read at a time: turns, and about how many characters (one turn at least). */
const AT_ONCE = 32
const AT_ONCE_CHARS = 1_000_000
/** The most text kept, in characters. */
export const KEPT_MAX = 12_000_000

export type ReadTurns = (turns: [question: number, reply: number][]) => Promise<ChatEntry[][] | null>

interface Turn {
  /** Where its last reply starts in the file: another one tells a turn that has gone on since. */
  reply: number
  /** How much text it has. Known on once its rows were let go of, so they are not read for nothing. */
  size: number
  shown: readonly ChatShown[] | null
}

export class Glimpses {
  /** By the turn's place in the outline, which only grows (a conversation read anew is cleared). */
  private turns: (Turn | undefined)[] = []
  /** How much text is kept, and the first and the last turn kept. */
  private kept = 0
  private first = 0
  private last = -1
  /** The turn the thumb is at. Those less than `reach` away from it are all here. */
  private near = 0
  private reach = 0
  private outline: ChatOutline | null = null
  private came: (() => void) | null = null
  private reading = false
  /** Read while the thumb is held only. */
  private going = false
  private cleared = 0
  private readonly ask: ReadTurns

  constructor(ask: ReadTurns) {
    this.ask = ask
  }

  /** What a turn shows, as far as it is told without reading it whole; undefined when not here. */
  of(outline: ChatOutline, turn: number): readonly ChatShown[] | undefined {
    const t = this.turns[turn]
    return t && t.reply === outline.replyAt[turn] ? (t.shown ?? undefined) : undefined
  }

  /** Reads the turns around `turn`, and on from there, until told to stop; `came` is told as some are here. */
  read(outline: ChatOutline, turn: number, came: () => void): void {
    this.reach = outline === this.outline ? Math.max(0, this.reach - Math.abs(turn - this.near)) : 0
    this.near = turn
    this.came = came
    this.outline = outline
    this.going = true
    if (!this.reading) void this.readOn()
  }

  /** The thumb was let go: no more is read. What is here stays for the next time. */
  stop(): void {
    this.going = false
    this.came = null
  }

  /** Nothing is kept, and no more read. */
  clear(): void {
    this.stop()
    this.cleared++
    this.outline = null
    this.turns = []
    this.kept = 0
    this.first = 0
    this.last = -1
  }

  private async readOn(): Promise<void> {
    this.reading = true
    try {
      while (this.going && this.outline) {
        const outline = this.outline
        const turns = this.nextTurns(outline)
        if (!turns.length) return
        const { cleared } = this
        const read = await this.ask(turns.map((i) => [outline.ask[i]! < 0 ? -1 : outline.at[i]!, outline.replyAt[i]!])).catch(() => null)
        // Another conversation's by now (it was read anew).
        if (cleared !== this.cleared) continue
        if (!read) {
          // Not here after all: asked for again as the thumb next moves, not over and over by itself.
          this.reach = Math.min(this.reach, ...turns.map((i) => Math.abs(i - this.near)))
          return
        }
        turns.forEach((i, n) => this.keep(i, outline.replyAt[i]!, shownOf(outline, i, read[n] ?? [])))
        while (this.kept > KEPT_MAX && this.first < this.last) this.letGo(this.farthest(this.first, this.last))
        this.came?.()
      }
    } finally {
      this.reading = false
    }
  }

  private keep(turn: number, reply: number, shown: readonly ChatShown[]): void {
    if (this.turns[turn]?.shown) this.kept -= this.turns[turn]!.size
    let size = 0
    for (const b of shown) if (b.kind === 'user' || b.kind === 'text') size += b.text.length
    this.turns[turn] = { reply, size, shown }
    this.kept += size
    this.first = this.last < 0 ? turn : Math.min(this.first, turn)
    this.last = Math.max(this.last, turn)
  }

  private farthest(first: number, last: number): number {
    return this.near - first >= last - this.near ? first : last
  }

  /** Lets go of the rows of the first or the last turn kept. */
  private letGo(turn: number): void {
    const t = this.turns[turn]!
    this.kept -= t.size
    t.shown = null
    this.reach = Math.min(this.reach, Math.abs(turn - this.near))
    while (this.first < this.last && !this.turns[this.first]?.shown) this.first++
    while (this.last > this.first && !this.turns[this.last]?.shown) this.last--
  }

  private sizeOf(outline: ChatOutline, turn: number): number {
    const t = this.turns[turn]
    return t && t.reply === outline.replyAt[turn] ? t.size : Math.max(0, outline.ask[turn]!) + Math.max(0, outline.reply[turn]!)
  }

  /**
   * The nearest turns not here yet, in the file's order: as many as there is room for, once those
   * farther away than they are have given way.
   */
  private nextTurns(outline: ChatOutline): number[] {
    const count = outline.at.length
    const turns: number[] = []
    let text = 0
    let room = KEPT_MAX - this.kept
    let { first, last } = this
    const makeRoom = (size: number, off: number): boolean => {
      while (room < size && first <= last) {
        const far = this.farthest(first, last)
        if (Math.abs(far - this.near) <= off) break
        if (this.turns[far]?.shown) room += this.turns[far]!.size
        if (far === first) first++
        else last--
      }
      return room >= size
    }
    const most = Math.max(this.near, count - 1 - this.near)
    for (; this.reach <= most && turns.length < AT_ONCE && text < AT_ONCE_CHARS; this.reach++) {
      const off = this.reach
      for (const i of off ? [this.near + off, this.near - off] : [this.near]) {
        if (i < 0 || i >= count || this.of(outline, i)) continue
        const size = this.sizeOf(outline, i)
        // Full: the rest is farther away than all that is kept. (The thumb's own turn is read whatever its size.)
        if (!makeRoom(size, off) && off) return turns.sort((a, b) => a - b)
        turns.push(i)
        text += size
        room -= size
      }
    }
    return turns.sort((a, b) => a - b)
  }
}

/** A turn's rows: its question, a faint row in place of its steps (they are not read), and its last reply. */
function shownOf(outline: ChatOutline, turn: number, entries: readonly ChatEntry[]): ChatShown[] {
  const items = reduceChat([], entries)
  const question = items.find((i) => i.kind === 'user')
  const reply = items.findLast((i) => i.kind === 'text' && !i.update)
  const faint = (what: string): ChatShown => ({ kind: 'turn-steps', id: `unread-${what}:${outline.at[turn]}`, blocks: [] })
  return [
    ...(question ? [question] : outline.ask[turn]! >= 0 ? [faint('question')] : []),
    ...(outline.steps[turn] ? [faint('steps')] : []),
    ...(reply ? [reply] : outline.reply[turn]! >= 0 ? [faint('reply')] : []),
  ]
}

/** A row standing in for what is not read (see shownOf). */
export function isFaint(block: ChatShown): boolean {
  return block.kind === 'turn-steps' && !block.blocks.length
}
