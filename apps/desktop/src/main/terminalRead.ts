// `oyakata terminal read`: the latest lines of a session's terminal, as the terminal shows them. What it
// printed is drawn in a terminal with no screen (@xterm/headless), so a line typed over, a progress bar
// or a cleared screen reads as it looks, not as the pieces it was drawn with.

import { findSession, terminalReadText, type AppState, type CliReply, type Session, type TerminalReadRequest } from '@oyakata/core'
import type { RecentOutput } from './sessionHost.ts'

/** The most that is printed at once (characters): an agent reads it into its conversation. */
const MAX_CHARS = 100_000
/** As much as a terminal in the window keeps to scroll back to. */
const SCROLLBACK = 10_000

// The key in the address a session's own `oyakata` command and hooks use (see hookPaths.ts), as a
// listing of its variables shows it: it speaks for that session, so another is not given it. A shell
// can break such a line itself anywhere (PowerShell does), or cut it short, so spaces and line ends
// may be between any two characters, and any part of the key counts once the address before it is there.
const spaced = (text: string) => [...text].map((c) => c.replace(/[.?/]/, '\\$&')).join('\\s*')
const KINDS = `(?:${['hook', 'usage', 'cli'].map(spaced).join('|')})`
// It starts with a character of the key, not a space: a long run of spaces would be tried from each one.
const hex = (least: number) => `[0-9a-f](?:\\s*[0-9a-f]){${least - 1},63}`
const KEYS: [RegExp, string][] = [
  [new RegExp(`(${spaced('127.0.0.1:')}(?:\\s*\\d)+\\s*/\\s*${KINDS}\\s*/\\s*)${hex(1)}`, 'g'), '$1(hidden)'],
  // Where the start of the address is gone, or the whole of it but the key's end.
  [new RegExp(`(/\\s*${KINDS}\\s*/\\s*)${hex(16)}`, 'g'), '$1(hidden)'],
  [new RegExp(`${hex(8)}(\\s*${spaced('?session=')})`, 'g'), '(hidden)$1'],
]
const withoutKeys = (text: string): string => KEYS.reduce((t, [key, hidden]) => t.replace(key, hidden), text)

/** The last `count` lines a terminal shows, the empty ones at its end left out. `more`: earlier text was omitted. */
export async function shownLines({ data, size }: RecentOutput, count: number): Promise<{ lines: string[]; more: boolean }> {
  // Loaded when first asked for: most runs of the app never read a terminal.
  const { Terminal } = (await import('@xterm/headless')).default
  const term = new Terminal({ cols: size.cols, rows: size.rows, scrollback: SCROLLBACK, allowProposedApi: true })
  try {
    await new Promise<void>((resolve) => term.write(data, resolve))
    const buffer = term.buffer.active
    const all: string[] = []
    for (let y = 0; y < buffer.length; y++) {
      const row = buffer.getLine(y)
      if (!row) continue
      // A long line goes on over the rows after it, where its own end is not trimmed.
      const text = row.translateToString(!buffer.getLine(y + 1)?.isWrapped)
      if (row.isWrapped && all.length) all[all.length - 1] += text
      else all.push(text)
    }
    while (all.length && !all.at(-1)!.trim()) all.pop()
    // Before it is cut to the lines asked for, which could start in the middle of one.
    const shown = all.length ? withoutKeys(all.join('\n')).split('\n') : []
    const lines = shown.slice(-count)
    let chars = lines.reduce((sum, line) => sum + line.length + 1, 0)
    while (lines.length > 1 && chars > MAX_CHARS) chars -= lines.shift()!.length + 1
    // One line can exceed the whole budget. Do not split a surrogate pair at the cut.
    if (lines.length === 1 && lines[0]!.length > MAX_CHARS) {
      const tail = lines[0]!.slice(-MAX_CHARS).replace(/^[\uDC00-\uDFFF]/, '')
      return { lines: [tail], more: true }
    }
    return { lines, more: lines.length < shown.length }
  } finally {
    term.dispose()
  }
}

export async function terminalReadCommand(
  request: TerminalReadRequest,
  state: AppState | null,
  /** The session's folder, and whether it runs in a terminal; undefined when it is not running. */
  running: (session: Session) => { folder: string; terminal: boolean } | undefined,
  output: (id: string) => Promise<RecentOutput | null>,
  /** False when the session host is of an earlier version, which cannot say (see hostReads). */
  hostReads: () => boolean,
): Promise<CliReply> {
  if (!state) return { ok: false, message: 'oyakata: the app is still loading' }
  const found = findSession(state, request.name)
  if ('error' in found) return { ok: false, message: found.error }
  const { session } = found
  const process = running(session)
  if (!process) return { ok: false, message: `oyakata: "${session.title}" is not running` }
  if (!process.terminal) return { ok: false, message: `oyakata: "${session.title}" runs as a chat, with no terminal; use oyakata session read` }
  const recent = await output(session.id)
  if (!recent) {
    return { ok: false, message: hostReads() ? `oyakata: the terminal of "${session.title}" did not answer` : 'oyakata: the session host is of an earlier version and cannot read terminals; Restart session host in the Resource manager changes it' }
  }
  const { lines, more } = await shownLines(recent, request.lines)
  return { ok: true, message: terminalReadText(session, process.folder, lines, more) }
}
