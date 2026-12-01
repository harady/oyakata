// The sessions compacting their conversation now, as their agents say (see core/compaction.ts).

import { useSyncExternalStore } from 'react'

/** Each session compacting, and whether it began by itself (else it was asked to). */
const compacting = new Map<string, 'asked' | 'by-itself'>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteCompacting(sessionId: string, on: boolean, byItself = false): void {
  const now = on ? (byItself ? 'by-itself' : 'asked') : undefined
  if (compacting.get(sessionId) === now) return
  if (now) compacting.set(sessionId, now)
  else compacting.delete(sessionId)
  for (const listener of listeners) listener()
}

export function isCompacting(sessionId: string): boolean {
  return compacting.has(sessionId)
}

export function useCompacting(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => isCompacting(sessionId))
}

/** Compacting because it was asked to, rather than by itself. */
export function useCompactionAsked(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => compacting.get(sessionId) === 'asked')
}
