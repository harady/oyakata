// A name given in the app (the `oyakata` command, or the tab) also goes to the
// Claude Code conversation, as `/rename <name>`, so the name other sessions
// address messages to agrees with the tab (see `namesToSendToAgent`).
//
// It is typed only between turns, and only into an empty input box: never while
// the agent works or waits for an answer, while a menu of its own is open, while
// something half-typed sits in its box or is being put together with an IME, or right
// after someone typed there. The screen is read each time; when it cannot be read,
// nothing is typed. Before Enter it is looked at again, so words someone started typing
// meanwhile are not sent with it.
// `/rename` runs in Claude Code itself and starts no turn (checked against
// Claude Code 2.1.332: no UserPromptSubmit and no Stop), so the session stays waiting.
// A conversation resumed after a restart is idle at its box without having said anything
// (its status is 'running'), and is told the name too, unless a message waits to go to it.

import { claudeInputEmpty, namesToSendToAgent, renameCommand, selectorOpen, type AppState, type CurrentName, type Session, type SessionStatus } from '@oyakata/core'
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

/**
 * Whether the app may type into the session now. 'running' counts only with hooks, where it
 * means the agent has reported nothing since it started (resumed, idle at its box); without
 * them the status is guessed from the terminal and the agent may be working.
 */
function readyForKeys(session: Session): boolean {
  const sessionId = session.id
  if (!READY.has(terminals.statusOf(sessionId)) || terminals.mayBeWorking(sessionId)) return false
  if (terminals.inputWithin(sessionId, TYPING_MS) || terminals.composingIn(sessionId) || terminals.messagePending(sessionId)) return false
  if (!terminals.drawsHere(sessionId)) {
    terminals.startHidden(session)
    return false
  }
  return boxIsEmpty(sessionId)
}

function check(state: AppState | null, current: readonly CurrentName[]): void {
  if (!state) return
  // Once Claude Code reports the name sent, a name that goes astray later is sent again. Only
  // an agreement seen clears it: names that cannot be read for a moment clear nothing.
  for (const [id, name] of sent) {
    const vendorSessionId = state.sessions.find((s) => s.id === id)?.vendorSessionId
    if (current.some((c) => c.sessionId === vendorSessionId && c.name === name)) sent.delete(id)
  }
  for (const { sessionId, name } of namesToSendToAgent(state, current)) {
    if (sent.get(sessionId) === name || !terminals.looksAfter(sessionId)) continue
    const session = state.sessions.find((s) => s.id === sessionId)
    if (!session || !readyForKeys(session)) continue
    if (terminals.sendCommand(sessionId, renameCommand(name), () => READY.has(terminals.statusOf(sessionId)) && !terminals.mayBeWorking(sessionId))) sent.set(sessionId, name)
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
