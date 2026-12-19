// What each turn of a long conversation's parts not read shows first and last (its question and its
// last reply), for the chat to show as its scrollbar's thumb is dragged through them (chatPeek.tsx).
// Read once the thumb is taken hold of, some turns at a time, those nearest the thumb first: all
// of a few hundred megabytes are here in a moment, where reading the parts themselves took longer
// than the thumb stayed in them.

import { reduceChat, type ChatEntry, type ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline.ts'

/** Turns read at a time. */
const AT_ONCE = 32
/** Once this much text is kept, only the turns the thumb is at are read. */
const KEPT_MAX = 12_000_000

export type ReadTurns = (turns: [question: number, reply: number][]) => Promise<ChatEntry[][] | null>

export class Glimpses {
  /** By where the turn starts in the file; the reply it was read with tells a turn that has gone on since. */
  private readonly rows = new Map<number, { reply: number; shown: readonly ChatShown[] }>()
  private kept = 0
  private reading = false
  private near = 0
  private outline: ChatOutline | null = null
  private came: (() => void) | null = null
  private readonly ask: ReadTurns

  constructor(ask: ReadTurns) {
    this.ask = ask
  }

  /** What a turn shows, as far as it is told without reading it whole; undefined when not read yet. */
  of(outline: ChatOutline, turn: number): readonly ChatShown[] | undefined {
    const kept = this.rows.get(outline.at[turn]!)
    return kept && kept.reply === outline.replyAt[turn] ? kept.shown : undefined
  }

  /** Reads the turns around `turn`, and on from there until all are here; `came` is told as some are. */
  read(outline: ChatOutline, turn: number, came: () => void): void {
    this.near = turn
    this.came = came
    this.outline = outline
    if (!this.reading) void this.readOn()
  }

  /** Nothing is kept, and no more read. */
  clear(): void {
    this.outline = null
    this.came = null
    this.rows.clear()
    this.kept = 0
  }

  private async readOn(): Promise<void> {
    this.reading = true
    try {
      for (;;) {
        const outline = this.outline
        if (!outline) return
        const turns = this.nextTurns(outline)
        if (!turns.length) return
        const read = await this.ask(turns.map((i) => [outline.ask[i]! < 0 ? -1 : outline.at[i]!, outline.replyAt[i]!])).catch(() => null)
        if (!read) return
        // Read further, or anew, meanwhile: these are asked for again, as it is now.
        if (this.outline !== outline) continue
        turns.forEach((i, n) => {
          const shown = shownOf(outline, i, read[n] ?? [])
          for (const b of shown) if (b.kind === 'user' || b.kind === 'text') this.kept += b.text.length
          this.rows.set(outline.at[i]!, { reply: outline.replyAt[i]!, shown })
        })
        this.came?.()
      }
    } finally {
      this.reading = false
    }
  }

  /** The turns not here yet that are nearest, in the file's order. */
  private nextTurns(outline: ChatOutline): number[] {
    const count = outline.at.length
    const most = this.kept > KEPT_MAX ? AT_ONCE / 2 : count
    const turns: number[] = []
    for (let off = 0; off <= most && turns.length < AT_ONCE; off++) {
      for (const i of off ? [this.near + off, this.near - off] : [this.near]) {
        if (i >= 0 && i < count && !this.of(outline, i)) turns.push(i)
      }
    }
    return turns.sort((a, b) => a - b)
  }
}

/** A turn's rows: its question, a faint row in place of its steps (they are not read), and its last reply. */
function shownOf(outline: ChatOutline, turn: number, entries: readonly ChatEntry[]): ChatShown[] {
  const items = reduceChat([], entries)
  const question = items.find((i) => i.kind === 'user')
  const reply = items.findLast((i) => i.kind === 'text')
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
