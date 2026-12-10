// How sessions share the computer (see shared/sessionPriority.ts), as the settings say: below
// normal priority, and keeping to three quarters of the processors (Windows). Read from each change
// of the state; the session host is told as it comes and whenever they change (see sessionHost.ts),
// and the programs this process starts itself follow them too.

import { keepsProcessorsFree, lowersAgentPriority, type AppSettings } from '@oyakata/core'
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
