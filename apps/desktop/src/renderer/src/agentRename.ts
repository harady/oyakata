// A name given in the app (the `oyakata` command, or the tab) also goes to the
// Claude Code conversation, as `/rename <name>`, so the name other sessions
// address messages to agrees with the tab (see `namesToSendToAgent`).
//
// It is typed only between turns, and only into an empty input box: never while
// the agent works or waits for an answer, while a menu of its own is open, while
// something half-typed sits in its box, or right after someone typed there. The
// screen is read each time; when it cannot be read, nothing is typed.
// `/rename` runs in Claude Code itself and starts no turn (checked against
// Claude Code 2.1.332: no UserPromptSubmit and no Stop), so the session stays waiting.
// A conversation resumed after a restart is idle at its box without having said anything
// (its status is 'running'), and is told the name too, unless a message waits to go to it.

import { claudeInputEmpty, namesToSendToAgent, renameCommand, selectorOpen, type AppState, type CurrentName, type SessionStatus } from '@oyakata/core'
import * as terminals from './terminalPool'

/** The agent has finished its turn, or has said nothing since it started, and waits at its box. */
const READY: ReadonlySet<SessionStatus> = new Set(['waiting', 'running'])
/** Someone typed in the terminal this recently: they may be about to type more. */
const TYPING_MS = 15_000
const CHECK_MS = 5_000

/** The name sent to each session in this run, so a name Claude Code reports differently is not sent again and again. */
const sent = new Map<string, string>()

/** Whether the agent's terminal shows an empty input box and nothing else waiting for keys. */
function boxIsEmpty(sessionId: string): boolean {
  if (selectorOpen(terminals.screenLines(sessionId))) return false
  return claudeInputEmpty(terminals.screenLines(sessionId, 40, { withoutDim: true })) === true
}

function check(state: AppState | null, current: readonly CurrentName[]): void {
  if (!state) return
  const due = namesToSendToAgent(state, current)
  // Once the two agree, a name that goes astray later (a resumed conversation back to the
  // name Claude Code makes up) is sent again.
  for (const id of sent.keys()) if (!due.some((d) => d.sessionId === id)) sent.delete(id)
  for (const { sessionId, name } of due) {
    if (sent.get(sessionId) === name) continue
    if (!READY.has(terminals.statusOf(sessionId)) || terminals.inputWithin(sessionId, TYPING_MS) || terminals.messagePending(sessionId)) continue
    if (!boxIsEmpty(sessionId)) continue
    if (terminals.sendCommand(sessionId, renameCommand(name))) sent.set(sessionId, name)
  }
}

/** Sends names as sessions become ready. Returns a function that stops it. */
export function startAgentRenames(source: () => AppState | null, current: () => readonly CurrentName[]): () => void {
  const off = terminals.onStatus(() => check(source(), current()))
  // Also after a rename while the agent was already waiting, and once typing has stopped.
  const timer = setInterval(() => check(source(), current()), CHECK_MS)
  return () => {
    off()
    clearInterval(timer)
  }
}
