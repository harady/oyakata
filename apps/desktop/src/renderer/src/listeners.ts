// Values kept outside React, read by components with useSyncExternalStore: who to tell when one
// changes.

export interface Listeners {
  /** Adds a listener and gives back what removes it (as useSyncExternalStore takes it). */
  subscribe: (listener: () => void) => () => void
  /** Tells every listener that the value changed. */
  tell: () => void
}

export function createListeners(): Listeners {
  const all = new Set<() => void>()
  return {
    subscribe: (listener) => {
      all.add(listener)
      return () => {
        all.delete(listener)
      }
    },
    tell: () => {
      for (const listener of all) listener()
    },
  }
}
