// The sessions compacting their conversation now, as their agents say (see core/compaction.ts).

import { useSyncExternalStore } from 'react'

const compacting = new Set<string>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteCompacting(sessionId: string, on: boolean): void {
  if (compacting.has(sessionId) === on) return
  if (on) compacting.add(sessionId)
  else compacting.delete(sessionId)
  for (const listener of listeners) listener()
}

export function useCompacting(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => compacting.has(sessionId))
}
