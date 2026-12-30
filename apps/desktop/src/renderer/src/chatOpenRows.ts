// Which rows of a chat the person opened or closed, kept while they read elsewhere.
import { useState, type SyntheticEvent } from 'react'
import { chatTerminal } from './chatTerminal'

/**
 * Rows the person opened or closed (a tool call, a turn's steps, its changes), by their block: one
 * that leaves the page as the person reads elsewhere comes back as it was.
 */
export const openRows = new Map<string, boolean>()
/**
 * `drawn` says if what the row opens to is to be on the page. A closed row's is not: a long turn has
 * hundreds of calls and notes, each made anew as the turn folds. The click that opens a row draws it
 * first, so it opens to what it holds at once. On the phone it always is: the browser's own search finds
 * words in closed rows, and opens them.
 */
export function useRememberedOpen(key: string): { open: boolean; drawn: boolean; onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => void; onClick: () => void } {
  const [open, setOpen] = useState(() => openRows.get(key) ?? false)
  const [clicked, setClicked] = useState(false)
  return {
    open,
    drawn: open || clicked || !!chatTerminal().remote,
    onClick: () => setClicked(true),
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
