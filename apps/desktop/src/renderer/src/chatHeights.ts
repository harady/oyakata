// The height of each row of a chat, for the rows it does not draw: the room it leaves for them above
// and below the rows it draws, and which row a scrollbar dragged into that room lands on. A row once
// drawn is measured and its height kept, so that it takes the same room when it leaves the page; one
// not drawn yet is estimated from its text, as the parts of a long conversation not read are (see
// shared/chatOutline.ts). One height for all the rows (the first rows drawn, averaged) moved the
// scrollbar and what was in view apart each time other rows were drawn.

import { contextReportStart, picturesByPath, withoutLines, type ChatShown } from '@oyakata/core'
import { chatColumns, LINE_HEIGHT, linesOf, PICTURES_HEIGHT, questionHeight, replyHeight, ROW_HEIGHT, textWidth, turnAtHeight, type ChatColumns } from '../../shared/chatOutline.ts'

/** Widths are taken in steps of this: a list a pixel wider or narrower is not estimated anew. */
const WIDTH_STEP = 32
/** Rows measured that are kept, the latest: a conversation read through holds far more. */
const KEEP = 4000
/** A plan in a call's row shows its first lines (see PlanRow in chat.tsx). */
const PLAN_LINES = 10

/** The list's width, in the steps the heights are taken at. */
export function widthStep(listWidth: number): number {
  return Math.floor(Math.max(0, listWidth) / WIDTH_STEP) * WIDTH_STEP
}

/** A chat's rows' heights, by their key: measured at the list's width (in steps), else estimated. */
export class RowHeights {
  private width = 0
  private max: number | undefined
  private columns: ChatColumns = chatColumns(0)
  private readonly measured = new Map<string, number>()
  /** Estimates kept with each row (the rows the conversation had keep the same object as it grows). */
  private estimates = new WeakMap<ChatShown, number>()
  /** The rows `tops` was last worked out for, and how many of them, from the first, still take what they took then. */
  private last: { blocks: readonly ChatShown[]; tops: Float64Array; sound: number } | null = null

  /** The width the heights are for (see widthStep), and the column's limit; true when either changed, and so did they. */
  setWidth(listWidth: number, max?: number): boolean {
    const width = widthStep(listWidth)
    if (width === this.width && max === this.max) return false
    this.width = width
    this.max = max
    this.columns = chatColumns(width, max)
    // Rows wrap anew at another width: those on the page are measured again as they are laid out.
    this.measured.clear()
    this.estimates = new WeakMap()
    this.last = null
    return true
  }

  /** A row on the page took `px`, the gap after it included. Which of which rows it is (`blocks[at]`) spares working out those before it again. */
  note(key: string, px: number, blocks?: readonly ChatShown[], at = 0): void {
    if (!(px > 0) || this.measured.get(key) === px) return
    if (this.last) this.last.sound = blocks === this.last.blocks ? Math.min(this.last.sound, at) : 0
    this.measured.delete(key)
    this.measured.set(key, px)
    if (this.measured.size > KEEP) this.measured.delete(this.measured.keys().next().value!)
  }

  /** The height of a row, the gap after it included: as measured, or as estimated. */
  of(block: ChatShown, key: string): number {
    const measured = this.measured.get(key)
    if (measured !== undefined) return measured
    let estimate = this.estimates.get(block)
    if (estimate === undefined) {
      estimate = estimatedHeight(block, this.columns)
      this.estimates.set(block, estimate)
    }
    return estimate
  }

  /**
   * Where each row starts, the rows one after another: one more than the rows, the last the height of
   * them all. Worked out from the first row that is another one, or was measured, since the last time:
   * a conversation grows at its end, and may have ten thousand rows before it.
   */
  tops(blocks: readonly ChatShown[], keyOf: (block: ChatShown) => string): Float64Array {
    const last = this.last
    const most = last ? Math.min(last.sound, blocks.length) : 0
    let same = 0
    while (same < most && blocks[same] === last!.blocks[same]) same++
    if (last && same === blocks.length && same === last.blocks.length) {
      last.blocks = blocks
      return last.tops
    }
    const tops = new Float64Array(blocks.length + 1)
    if (last) tops.set(last.tops.subarray(0, same + 1))
    for (let i = same; i < blocks.length; i++) tops[i + 1] = tops[i]! + this.of(blocks[i]!, keyOf(blocks[i]!))
    this.last = { blocks, tops, sound: blocks.length }
    return tops
  }
}

/** The row whose height (see RowHeights.tops) has `y` in it: the first for one above them, the last for one past them. */
export function rowAtHeight(tops: Float64Array, y: number): number {
  return turnAtHeight(tops, y)
}

/** How tall a row would be, estimated from what it shows, the gap after it included. */
export function estimatedHeight(block: ChatShown, columns: ChatColumns): number {
  switch (block.kind) {
    case 'user': {
      const byPath = picturesByPath(block.text)
      const { width, breaks } = textWidth(withoutLines(block.text, byPath.map((picture) => picture.line)))
      return questionHeight(width, breaks, columns) + (block.images.length || byPath.length ? PICTURES_HEIGHT : 0)
    }
    case 'text':
    case 'command-output': {
      const { width, breaks } = textWidth(block.kind === 'command-output' && block.command === 'context' ? contextReportStart(block.text) : block.text)
      return replyHeight(width, breaks, columns)
    }
    case 'tool': {
      if (block.plan) {
        const { width, breaks } = textWidth(block.plan)
        return ROW_HEIGHT + Math.min(PLAN_LINES, linesOf(width, breaks, columns.content)) * LINE_HEIGHT
      }
      // A question and its answer under the row.
      return ROW_HEIGHT + (block.asks?.length ?? 0) * 2 * LINE_HEIGHT
    }
    // Folded to one row, or one line: a run of calls, a turn's steps, its changes, a thought, a notice.
    default:
      return ROW_HEIGHT
  }
}
