// The folder on another machine that `oyakata session new --cwd ssh://…` names: found there before
// the window is asked to start anything, so that the command's answer says what stopped it.

import { isOnMachine, machineKey, parsePlace, placeText, vendorById, type AgentReadiness, type AppState, type Machine, type VendorId } from '@oyakata/core'
import type { FarFolders } from '../shared/farJobs'

/** What is asked of the machine (see farSessionParts.ts). */
export interface FarFolderParts {
  /** Reaches it, putting nothing on one that has nothing of the app's yet: why it could not, or null. */
  reach: (machine: Machine) => Promise<{ problem: 'first' | 'sessions' | 'other'; message: string } | null>
  folders: (machine: Machine, path: string) => Promise<FarFolders>
  agent: (machine: Machine, vendor: VendorId) => Promise<AgentReadiness>
  /** Whether the person trusts `folder`, asked once the machine is reached and before anything there is read; not asked when left out. */
  trusts?: (folder: string) => boolean
}

/**
 * What stopped it: no place or no machine worked on ('unknown'), a machine to connect to on this computer first
 * ('connect'), one that cannot be reached now ('apart'), or its folder ('trust': see FarFolderParts.trusts) or agent.
 */
export type FarStop = 'unknown' | 'connect' | 'apart' | 'trust' | 'folder' | 'agent'

/** Whether the person has worked on the machine of `place` in this app: a session was started there, or a folder of it trusted. */
export function workedOnMachine(state: AppState, place: string): boolean {
  const machine = machineKey(place)
  return !!machine && (state.sessions.some((s) => !s.draft && isOnMachine(s.cwd, machine)) || (state.settings?.trustedFolders ?? []).some((f) => isOnMachine(f, machine)))
}

/**
 * The folder `text` names on another machine, as it is there; or why no session of `vendor` starts in
 * it. A machine the person has not worked on is not even called: a session could have this
 * computer connect to any address with it. `why`: what stopped it, for who is told it in other words.
 */
export async function farSessionFolder(text: string, vendor: VendorId, state: AppState | null, parts: FarFolderParts): Promise<{ folder: string } | { error: string; why: FarStop }> {
  const place = parsePlace(text.trim())
  const machine = place?.machine
  if (!place || !machine) return { error: 'oyakata: --cwd on another machine is written as ssh://<name>/<full path> or wsl://<distribution>/<full path>', why: 'unknown' }
  const { name } = machine
  if (!state || !workedOnMachine(state, text.trim())) return { error: `oyakata: no session has been started on ${name} yet; the person starts the first one there, from the New session page`, why: 'unknown' }
  const why = await parts.reach(machine)
  if (why?.problem === 'first') return { error: `oyakata: ${name} has nothing of the app's yet; the person connects to it once, from the New session page`, why: 'connect' }
  if (why?.problem === 'sessions') return { error: `oyakata: an earlier Oyakata still runs sessions on ${name}; the person closes them, then connects again`, why: 'connect' }
  if (why) return { error: `oyakata: could not connect to ${name}, so nothing was started: ${why.message}`, why: 'apart' }
  if (parts.trusts && !parts.trusts(text.trim())) return { error: `oyakata: the folder is not trusted on ${name}, so nothing was started: ${place.path}`, why: 'trust' }
  let found: FarFolders
  try {
    found = await parts.folders(machine, place.path)
  } catch (err) {
    return { error: `oyakata: ${name} was reached, but did not say whether the folder is there, so nothing was started: ${err instanceof Error ? err.message : String(err)}`, why: 'apart' }
  }
  if ('problem' in found) {
    if (found.problem === 'missing') return { error: `oyakata: the folder is not there on ${name}: ${place.path}`, why: 'folder' }
    return { error: `oyakata: the folder cannot be opened on ${name}: ${place.path}`, why: 'folder' }
  }
  if (found.drives) return { error: `oyakata: --cwd needs a folder of ${name}, not its drives`, why: 'folder' }
  if ((await parts.agent(machine, vendor)) === 'not-installed') return { error: `oyakata: ${vendorById(vendor).label} was not found on ${name}, so nothing was started`, why: 'agent' }
  return { folder: placeText(machine, found.path) }
}
