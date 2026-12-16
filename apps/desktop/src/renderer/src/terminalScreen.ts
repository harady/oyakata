import { claudeBoxRows } from '@oyakata/core'
import { entries } from './terminalState'
import type { Drawing } from './terminalTypes'

type Line = ReturnType<Drawing['term']['buffer']['active']['getLine']>

/** A row with one character for each column: a wide character, or a cell of several, as "x"s. */
function columnsOf(line: Line): string {
  if (!line) return ''
  const text = line.translateToString(false)
  if (text.length === line.length) return text
  let row = ''
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x)
    const chars = cell?.getChars() ?? ''
    row += cell?.getWidth() === 1 ? (chars.length > 1 ? 'x' : chars || ' ') : 'x'
  }
  return row
}

/**
 * How the rows of Claude Code's input box on the live screen, and the one under it, are read (see
 * claudeBoxRows); undefined for the other rows. `cols`: how many columns to read, where something
 * is drawn beside the box. `apart`: a row that begins a line of its own, though the terminal has it
 * as the wrapped rest of the one before: rows drawn to their end one after the other count so.
 */
function boxRows(d: Drawing): (y: number) => { cols?: number; apart: boolean } | undefined {
  const buffer = d.term.buffer.active
  const rows: string[] = []
  for (let y = 0; y < d.term.rows; y++) rows.push(columnsOf(buffer.getLine(buffer.baseY + y)))
  const box = claudeBoxRows(rows, d.term.cols)
  return (y) => {
    const at = y - buffer.baseY
    if (!box || at < box.top || at > box.under + 1) return undefined
    return { cols: box.width < d.term.cols ? box.width : undefined, apart: at <= box.top + 1 || at >= box.under }
  }
}

export function replaying(d: Drawing): boolean {
  return d.awaitingReplay || d.replaying
}

/**
 * The last lines of a terminal's screen that hold text (it need not be shown). An agent that
 * draws inline leaves the rest of a new screen blank below its own last line.
 */
export function bottomLines(e: Drawing, count: number): string[] {
  const buffer = e.term.buffer.active
  let end = buffer.baseY + e.term.rows
  while (end > 0 && !buffer.getLine(end - 1)?.translateToString(true).trim()) end--
  const lines: string[] = []
  const box = boxRows(e)
  for (let y = Math.max(0, end - count); y < end; y++) lines.push(buffer.getLine(y)?.translateToString(true, 0, box(y)?.cols) ?? '')
  return lines
}

/** The cursor is just after Claude Code's prompt, rather than after its example's words. */
export function claudeCursorAtPromptStart(drawing: Drawing): boolean {
  const buffer = drawing.term.buffer.active
  const row = buffer.getLine(buffer.baseY + buffer.cursorY)
  return !!row && /^\s*❯\s+$/.test(row.translateToString(false, 0, buffer.cursorX))
}

/** The last lines shown in a session's terminal, as text, to read the choices of a selector. */
export function screenLines(sessionId: string, count = 40, options: { withoutDim?: boolean; currentScreen?: boolean } = {}): string[] {
  const e = entries.get(sessionId)?.drawing
  if (!e?.opened || replaying(e)) return []
  const buffer = e.term.buffer.active
  const end = buffer.baseY + e.term.rows
  const lines: string[] = []
  // Faint text (a hint such as an empty input box's example) is left out when asked: it is not typed text.
  const read = (line: Line, cols?: number): string => {
    if (!line) return ''
    if (!options.withoutDim) return cols === undefined ? line.translateToString(true) : line.translateToString(true, 0, cols).trimEnd()
    let text = ''
    for (let x = 0; x < Math.min(line.length, cols ?? line.length); x++) {
      const cell = line.getCell(x)
      if (!cell || cell.getWidth() === 0) continue
      text += cell.isDim() ? ' '.repeat(cell.getWidth()) : cell.getChars() || ' '
    }
    return text.trimEnd()
  }
  // A screen the output has not filled yet ends in blank lines; those are left out.
  // Sending to a terminal must never recognize a prompt that has scrolled off its live screen.
  const box = boxRows(e)
  for (let y = Math.max(options.currentScreen ? buffer.baseY : 0, end - count - e.term.rows); y < end; y++) {
    const line = buffer.getLine(y)
    const inBox = box(y)
    const text = read(line, inBox?.cols)
    // A line the terminal wrapped is joined back to the one it continues.
    if (line?.isWrapped && !inBox?.apart && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop()
  return lines.slice(-count)
}
