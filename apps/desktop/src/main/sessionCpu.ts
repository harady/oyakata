// How sessions share the computer (see shared/sessionPriority.ts), as the settings say: below
// normal priority, and keeping to three quarters of the processors (Windows). Read from each change
// of the state; the session host is told as it comes and whenever they change (see sessionHost.ts),
// and the programs this process starts itself follow them too.

import { keepsProcessorsFree, lowersAgentPriority, type AppSettings, type Machine } from '@oyakata/core'
import { setSessionsBelowNormal } from '../shared/sessionPriority'

export interface CpuShare {
  belowNormal: boolean
  keepProcessorsFree: boolean
}

let share: CpuShare = { belowNormal: true, keepProcessorsFree: false }
const listeners = new Set<(share: CpuShare) => void>()

/** The choice now (the defaults until the state says otherwise: below normal, every processor). */
export function cpuShare(): CpuShare {
  return share
}

/**
 * The choice for the sessions of another machine, of the kind `kind` (see place.ts). A WSL
 * distribution is this computer too: it follows the setting. A machine reached over SSH is not the
 * one the person's screen is on, so nothing there has to give way to it, and below normal costs
 * its sessions dear: while other work keeps some of a Windows machine's processors busy, a program
 * below normal can wait minutes for its turn with others idle (seen with a processor of fast and
 * slow cores). Its sessions run at the usual priority. The processors to keep free are this
 * computer's: on another machine none are.
 */
export function cpuShareOn(kind: Machine['kind']): CpuShare {
  return { belowNormal: kind === 'wsl' && share.belowNormal, keepProcessorsFree: false }
}

/** Called with the choice whenever it changes. */
export function onCpuShare(listener: (share: CpuShare) => void): void {
  listeners.add(listener)
}

/** The state, as read or changed: its settings' choice, passed on if it changed. */
export function noteCpuShare(state: unknown): void {
  const settings = (state as { settings?: AppSettings } | null)?.settings
  const next = { belowNormal: lowersAgentPriority(settings), keepProcessorsFree: keepsProcessorsFree(settings) }
  if (next.belowNormal === share.belowNormal && next.keepProcessorsFree === share.keepProcessorsFree) return
  share = next
  setSessionsBelowNormal(next.belowNormal)
  for (const listener of listeners) listener(next)
}
