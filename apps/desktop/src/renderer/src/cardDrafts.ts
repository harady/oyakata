// What someone has picked and written on a card (a question, a plan, a permission prompt) and not yet
// sent: kept while the card is off the page, as when another tab or workbench is looked at, or while
// the connection to its machine is made again. Each prompt has an id of its own, so what was written
// for one never shows on another; one the agent asks again has the id it had (see
// claudeStreamSessions.ts), which is why nothing is let go when a card is taken back. Only those of the
// last cards are kept. An app started again has nothing: none of this is in the storage.

import { useEffect, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { createListeners } from './listeners'

const drafts = new Map<string, Map<string, unknown>>()
const listeners = createListeners()
/** More than are ever open at once. */
const KEPT = 100

/** The phone's page leaves the computer they were for. */
export const forgetCardDrafts = (): void => drafts.clear()

/**
 * Keeps what may come after the card has left the page, such as what became of keys on their way:
 * kept at once, and told to the card if it is shown.
 */
export function keepOnPrompt(promptId: string, part: string, value: unknown): void {
  drafts.set(promptId, (drafts.get(promptId) ?? new Map<string, unknown>()).set(part, value))
  listeners.tell()
}

/** What keepOnPrompt last kept, read now. */
export const keptOnPrompt = <T>(promptId: string, part: string): T | undefined => drafts.get(promptId)?.get(part) as T | undefined

/** What keepOnPrompt last kept. */
export function useKeptOnPrompt<T>(promptId: string, part: string): T | undefined {
  return useSyncExternalStore(listeners.subscribe, () => drafts.get(promptId)?.get(part) as T | undefined)
}

/** State of a prompt's card (`part` names it within the card) that is as it was left when the card is shown again. */
export function useCardDraft<T>(promptId: string, part: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const kept = drafts.get(promptId)
    return kept?.has(part) ? (kept.get(part) as T) : initial
  })
  useEffect(() => {
    const kept = drafts.get(promptId) ?? new Map<string, unknown>()
    drafts.set(promptId, kept.set(part, value))
    for (const oldest of drafts.keys()) {
      if (drafts.size <= KEPT) break
      drafts.delete(oldest)
    }
  }, [promptId, part, value])
  return [value, setValue]
}
