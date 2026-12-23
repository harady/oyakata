// What a terminal printed, as it is kept on disk to show again above a new start (see the desktop
// app's terminalHistory.ts): no more lines than a terminal keeps to scroll back to.

/**
 * The end of a terminal's output with at most `lines` lines. A line is cut where the program
 * printed a line break, so what is kept starts at the start of one (not inside an escape sequence).
 */
export function terminalHistoryText(text: string, lines: number): string {
  let at = text.length
  for (let n = 0; n < lines; n++) {
    const before = text.lastIndexOf('\n', at - 1)
    if (before < 0) return text
    at = before
  }
  return text.slice(at + 1)
}

/** Whether a session ID can name a file of its own (the app's IDs: letters, digits, `_` and `-`). */
export function isPlainSessionId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id)
}

/**
 * What puts back the screen and the modes a terminal's output may have left on: the other screen of
 * a full-screen program (left with 1047, not 1049: that one also puts the cursor back where it was saved,
 * which with nothing saved is the top left, so what is drawn next lands on the lines just printed), then a soft reset (colors, a hidden cursor, application cursor keys, a
 * scroll region: set with no margins it would move the cursor home), mouse and focus reporting, and
 * bracketed paste. Written after the output kept
 * from before a restart, on the page and in what is kept after it.
 */
export const TERMINAL_MODES_RESET =
  '\x1b[?1047l\x1b[!p\x1b[0m\x1b[?1l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[?25h\r\n'

/**
 * What moves all a terminal of `rows` rows shows up into its scrollback, leaving the cursor at the top
 * of an empty screen: a new start draws there (a shell under Windows draws its whole screen from the
 * top, over what is on it), with what was kept just above.
 */
export function terminalHistoryRoom(rows: number): string {
  return '\r' + '\n'.repeat(Math.max(1, Math.min(rows, 1000))) + '\x1b[H'
}

/** What is drawn after the output kept from before a restart: the modes put back, then a dim line saying what is above. */
export function terminalHistoryEnd(label: string): string {
  return TERMINAL_MODES_RESET + `\x1b[90m[${label}]\x1b[0m\r\n`
}
