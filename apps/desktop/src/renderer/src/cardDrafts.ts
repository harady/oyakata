// What someone has picked and written on a card (a question, a plan, a permission prompt) and not yet
// sent: kept while the card is off the page, as when another tab or workbench is looked at. Each prompt
// has an id of its own, never used again, so what was written for one never shows on another. An app
// started again asks under new ids: there is nothing to keep in the storage.

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

const drafts = new Map<string, Map<string, unknown>>()

/** The prompt was answered or taken back: what was being written for it is let go. */
export function forgetCardDraft(promptId: string): void {
  drafts.delete(promptId)
}

/** The phone's page leaves the computer they were for. */
export const forgetCardDrafts = (): void => drafts.clear()

/** State of a prompt's card (`part` names it within the card) that is as it was left when the card is shown again. */
export function useCardDraft<T>(promptId: string, part: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const kept = drafts.get(promptId)
    return kept?.has(part) ? (kept.get(part) as T) : initial
  })
  useEffect(() => {
    const kept = drafts.get(promptId) ?? new Map<string, unknown>()
    drafts.set(promptId, kept.set(part, value))
  }, [promptId, part, value])
  return [value, setValue]
}
