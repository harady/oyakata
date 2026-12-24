// What waits for a session on another machine (a message held for it, a word to go on) is for the
// machine it waited for: not for another that answers to its name when the session starts again.

import { parsePlace } from '@oyakata/core'
import { sessionById } from './appState'
import { machineName } from './farConversations'
import { meantFor } from './machineIdentity'
import { machineHasSaidWho } from './machineReady'

/** Which machine what has waited since `since` for session `id` was meant for (see meantFor). */
export function waitedFor(id: string, since: number): 'this' | 'another' | 'unknown' {
  const machine = parsePlace(sessionById(id)?.cwd ?? '')?.machine
  if (!machine) return 'this'
  const name = machineName(machine)
  return meantFor(id, name, since, machineHasSaidWho(name))
}
