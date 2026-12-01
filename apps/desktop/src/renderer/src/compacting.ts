// The sessions compacting their conversation now, as their agents say (see core/compaction.ts).

import { useSyncExternalStore } from 'react'

/** Each session compacting: since when, and whether it began by itself (else it was asked to). */
const compacting = new Map<string, { since: number; byItself: boolean }>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteCompacting(sessionId: string, on: boolean, byItself = false): void {
  const was = compacting.get(sessionId)
  if (on ? was?.byItself === byItself : !was) return
  if (on) compacting.set(sessionId, { since: Date.now(), byItself })
  else compacting.delete(sessionId)
  for (const listener of listeners) listener()
}

export function isCompacting(sessionId: string): boolean {
  return compacting.has(sessionId)
}

export function useCompacting(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => isCompacting(sessionId))
}

/** Since when it has compacted because it was asked to; null when it does not, or began by itself. */
export function useCompactionAskedSince(sessionId: string): number | null {
  return useSyncExternalStore(subscribe, () => {
    const now = compacting.get(sessionId)
    return now && !now.byItself ? now.since : null
  })
}
