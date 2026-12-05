// Which rows of a chat the person opened or closed, kept while they read elsewhere.
import { useState, type SyntheticEvent } from 'react'

/**
 * Rows the person opened or closed (a tool call, a turn's steps, its changes), by their block: one
 * that leaves the page as the person reads elsewhere comes back as it was.
 */
export const openRows = new Map<string, boolean>()
export function useRememberedOpen(key: string): { open: boolean; onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => void } {
  const [open, setOpen] = useState(() => openRows.get(key) ?? false)
  return {
    open,
    onToggle: (e) => {
      const now = e.currentTarget.open
      if (now === open) return
      setOpen(now)
      openRows.delete(key)
      openRows.set(key, now)
      // Kept for the rows opened most recently.
      if (openRows.size > 2000) openRows.delete(openRows.keys().next().value!)
    },
  }
}
