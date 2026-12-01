// The sessions compacting their conversation now, as their agents say (see core/compaction.ts).

import { useSyncExternalStore } from 'react'

/** Each session compacting: from where in the count, and whether it began by itself (else it was asked to). */
const compacting = new Map<string, { since: number; byItself: boolean }>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let noted = 0
/**
 * The next place in the order things are noted here: a message sent, a compaction begun. Which
 * came first is told by it even within one millisecond.
 */
export function nextNoted(): number {
  return ++noted
}

export function noteCompacting(sessionId: string, on: boolean, byItself = false): void {
  const was = compacting.get(sessionId)
  if (on ? was?.byItself === byItself : !was) return
  if (on) compacting.set(sessionId, { since: nextNoted(), byItself })
  else compacting.delete(sessionId)
  for (const listener of listeners) listener()
}

export function isCompacting(sessionId: string): boolean {
  return compacting.has(sessionId)
}

export function useCompacting(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => isCompacting(sessionId))
}

/** Where in the count a compaction it was asked for began; null when there is none, or it began by itself. */
export function useCompactionAskedSince(sessionId: string): number | null {
  return useSyncExternalStore(subscribe, () => {
    const now = compacting.get(sessionId)
    return now && !now.byItself ? now.since : null
  })
}
