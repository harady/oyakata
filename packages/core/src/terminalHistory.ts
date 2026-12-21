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
 * What is written into a terminal after its output from before a restart, before its new start:
 * the screen and the modes that output may have left on are put back (the other screen of a
 * full-screen program, mouse reporting, a hidden cursor, colors), then a dim line says what is above.
 */
export function terminalHistoryEnd(label: string): string {
  return '\x1b[0m\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\r\n' + `\x1b[90m[${label}]\x1b[0m\r\n`
}
