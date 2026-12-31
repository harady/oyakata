// How long a chat would be, turn by turn, for the parts of a long conversation it has not read: the
// chat worker reads the file once for an outline of it (see main/chatOutline.ts), and the chat lays
// the parts not read out as space of about the height they would have, so that its scrollbar is
// the whole conversation's. Each turn shows its question, a row for its steps (calls, and replies
// before the last, folded), and its last reply: estimated from their lengths, not from the bytes of
// the file (a picture or a command's output takes many bytes and little room once folded).

/** A conversation turn by turn, as far as the chat worker has read it. */
export interface ChatOutline {
  /** How far the file was read: the end of its last whole line. */
  size: number
  /** Where each turn starts in the file: its question's line (0 for what came before the first one). */
  at: number[]
  /** Its question's width in characters (one as wide as two counts two), and its line breaks; -1: none. */
  ask: number[]
  askBreaks: number[]
  /** The turns whose question the person wrote (not another session or the app), in order. */
  ownTurns: number[]
  /**
   * The start of each of those questions, in the same order, one to a line. One string, not one for
   * each: a page keeps the outline of a long conversation, and thousands of them would be gone
   * through each time it frees memory. Split when the list of them is shown.
   */
  ownHeads: string
  /** Pictures given with its question. */
  pictures: number[]
  /** 1 when it has steps (calls, or replies before its last), shown folded in one row. */
  steps: number[]
  /** Its last reply's width in characters and its line breaks; -1: none. */
  reply: number[]
  replyBreaks: number[]
  /** Where that reply's line starts in the file; -1: none. */
  replyAt: number[]
}

/** How wide a text is, counting a character as wide as two (Japanese, Chinese, Korean) twice, and its line breaks. */
export function textWidth(text: string): { width: number; breaks: number } {
  let width = 0
  let breaks = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10) breaks++
    else width += c >= 0x1100 && !(c >= 0xd800 && c <= 0xdbff) ? 2 : 1
  }
  return { width, breaks }
}

// What the chat's style draws (styles.css): messages up to 760 px wide unless set wider, rows 10 px apart, a question
// in a bubble up to 85% of that, text of about 7 px a character and 21 px a line.
const MAX_WIDTH = 760
const SIDES = 32
const GAP = 10
const CHAR_PX = 7.2
const LINE_PX = 21
const QUESTION_EXTRA_PX = 32
const PICTURE_PX = 110
const STEPS_PX = 28
const REPLY_EXTRA_PX = 24

/** Lines a text of `width` characters and `breaks` line breaks takes in `px` (a paragraph's space counted as a line). */
export function linesOf(width: number, breaks: number, px: number): number {
  return Math.max(1, Math.ceil((width * CHAR_PX) / px) + breaks)
}

/** The room text has in a chat `listWidth` wide: a reply's column, and a question's bubble in it. */
export interface ChatColumns {
  content: number
  bubble: number
}
export function chatColumns(listWidth: number, max = MAX_WIDTH): ChatColumns {
  const content = Math.max(200, Math.min(max, listWidth - SIDES))
  return { content, bubble: content * 0.85 - 24 }
}

// Estimated heights, each with the gap after it: what the chat leaves for what it does not draw.
/** A question of `width` characters and `breaks` line breaks, in its bubble. */
export function questionHeight(width: number, breaks: number, columns: ChatColumns): number {
  return linesOf(width, breaks, columns.bubble) * LINE_PX + QUESTION_EXTRA_PX + GAP
}
/** A reply of `width` characters and `breaks` line breaks. */
export function replyHeight(width: number, breaks: number, columns: ChatColumns): number {
  return linesOf(width, breaks, columns.content) * LINE_PX + REPLY_EXTRA_PX + GAP
}
/** A row of one line, folded: a turn's steps, a tool call. */
export const ROW_HEIGHT = STEPS_PX + GAP
/** What pictures given with a question add to it. */
export const PICTURES_HEIGHT = PICTURE_PX
/** A line of text. */
export const LINE_HEIGHT = LINE_PX

/**
 * Where each turn's estimated height starts, from the outline's first turn, for a chat `listWidth`
 * wide: one more than the turns, the last the height of them all.
 */
export function turnTops(outline: ChatOutline, listWidth: number, max?: number): Float64Array {
  const columns = chatColumns(listWidth, max)
  const n = outline.at.length
  const tops = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    let height = 0
    if (outline.ask[i]! >= 0) height += questionHeight(outline.ask[i]!, outline.askBreaks[i]!, columns)
    height += outline.pictures[i]! * PICTURE_PX
    if (outline.steps[i]) height += ROW_HEIGHT
    if (outline.reply[i]! >= 0) height += replyHeight(outline.reply[i]!, outline.replyBreaks[i]!, columns)
    tops[i + 1] = tops[i]! + height
  }
  return tops
}

/** The first turn that starts at or after `at` in the file (the number of turns when none does). */
export function turnFrom(outline: ChatOutline, at: number): number {
  let lo = 0
  let hi = outline.at.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (outline.at[mid]! < at) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The turn whose estimated height has `y` in it (see turnTops); the last for one past them all. */
export function turnAtHeight(tops: Float64Array, y: number): number {
  let lo = 0
  let hi = tops.length - 2
  if (hi < 0) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (tops[mid]! <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}
