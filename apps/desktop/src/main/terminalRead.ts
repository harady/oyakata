// `oyakata terminal read`: the latest lines of a session's terminal, as the terminal shows them. What it
// printed is drawn in a terminal with no screen (@xterm/headless), so a line typed over, a progress bar
// or a cleared screen reads as it looks, not as the pieces it was drawn with.

import { findSession, terminalReadText, type AppState, type CliReply, type Session, type TerminalReadRequest } from '@oyakata/core'
import type { RecentOutput } from './sessionHost.ts'

/** The most that is printed at once (characters): an agent reads it into its conversation. */
const MAX_CHARS = 100_000
/** As much as a terminal in the window keeps to scroll back to. */
const SCROLLBACK = 10_000

/**
 * The address a session's own `oyakata` command uses, as a listing of its variables shows it: it
 * speaks for that session, so another is not given it.
 */
const SESSION_ADDRESS = /\/[0-9a-f]{64}\?session=/g

/** The last `count` lines a terminal shows, the empty ones at its end left out. `more`: there are earlier ones. */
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
    const lines = all.slice(-count)
    let chars = lines.reduce((sum, line) => sum + line.length + 1, 0)
    while (lines.length > 1 && chars > MAX_CHARS) chars -= lines.shift()!.length + 1
    if (chars > MAX_CHARS) lines[0] = lines[0]!.slice(-MAX_CHARS)
    return { lines, more: lines.length < all.length }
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
  return { ok: true, message: terminalReadText(session, process.folder, lines, more).replace(SESSION_ADDRESS, '/(hidden)?session=') }
}
