// A name given in the app (the `oyakata` command, or the tab) also goes to the
// Claude Code conversation, as `/rename <name>`, so the name other sessions
// address messages to agrees with the tab (see `namesToSendToAgent`).
//
// It is typed only between turns: never while the agent works or waits for an
// answer, and not while someone has just been typing in that terminal.

import { namesToSendToAgent, renameCommand, type AppState, type SessionStatus } from '@oyakata/core'
import * as terminals from './terminalPool'

/** The agent has finished its turn and waits for the next message. */
const READY: ReadonlySet<SessionStatus> = new Set(['waiting'])
/** Someone typed in the terminal this recently: they may be in the middle of a line. */
const TYPING_MS = 15_000
const CHECK_MS = 5_000

/** The name sent to each session in this run, so a name Claude Code reports differently is not sent again and again. */
const sent = new Map<string, string>()

function check(state: AppState | null): void {
  if (!state) return
  for (const { sessionId, name } of namesToSendToAgent(state)) {
    if (sent.get(sessionId) === name) continue
    if (!READY.has(terminals.statusOf(sessionId)) || terminals.inputWithin(sessionId, TYPING_MS)) continue
    if (terminals.sendMessage(sessionId, renameCommand(name), 'claude')) sent.set(sessionId, name)
  }
}

/** Sends names as sessions become ready. Returns a function that stops it. */
export function startAgentRenames(source: () => AppState | null): () => void {
  const off = terminals.onStatus(() => check(source()))
  // Also after a rename while the agent was already waiting, and once typing has stopped.
  const timer = setInterval(() => check(source()), CHECK_MS)
  return () => {
    off()
    clearInterval(timer)
  }
}
