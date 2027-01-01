// What waits for a session on another machine (a message held for it, a word to go on) is for the
// machine it waited for: not for another that answers to its name when the session starts again.

import { type AppState, isOnMachine, parsePlace } from '@oyakata/core'
import { acpGoOnWaits } from './acpSessions'
import { appState, goOnDoneSince, noteGoOnTurn, sessionById } from './appState'
import { codexGoOnWaits } from './codexAppServerSessions'
import { machineName } from './farConversations'
import { goOnTurn } from './goOnTurns'
import { meantFor } from './machineIdentity'
import { machineHasSaidWho } from './machineReady'
import { ptys } from './mainContext'

/** The sessions on the machine of this name (see machineName) that were on the one before: those that do not run there by now. */
export const sessionsLeftOn = (name: string): string[] =>
  ((appState() as AppState | null)?.sessions ?? []).filter((s) => isOnMachine(s.cwd, name) && !ptys.has(s.id)).map((s) => s.id)

/** Which machine what has waited since `since` for session `id` was meant for (see meantFor). */
export function waitedFor(id: string, since: number): 'this' | 'another' | 'unknown' {
  const machine = parsePlace(sessionById(id)?.cwd ?? '')?.machine
  if (!machine) return 'this'
  const name = machineName(machine)
  return meantFor(id, name, since, machineHasSaidWho(name))
}

/**
 * Whether a session cut off mid-turn is given its turn to be asked to go on (see goOnTurn). 'never': it runs
 * now on another machine than the one it was cut off on, and waits no longer, nor after another start of the app;
 * or another window asked it since this one began to wait. `cutOff`: it waits as one cut off, not for its usage limit.
 */
export function turnToGoOn(id: string, shown: boolean, since?: number, cutOff = false): boolean | 'never' {
  if (cutOff && since !== undefined && goOnDoneSince(id, since)) return 'never'
  const on = waitedFor(id, since ?? Date.now())
  // No other request while one already handed over waits for the conversation to open.
  const given = on === 'this' && !codexGoOnWaits(id) && !acpGoOnWaits(id) && goOnTurn(id, shown, Date.now(), since)
  // The page may lose the host before its next poll takes the grant. Keep waiting
  // until the restart prompt is submitted (see notePrompt).
  noteGoOnTurn(id, on === 'another')
  return on === 'another' ? 'never' : given
}
