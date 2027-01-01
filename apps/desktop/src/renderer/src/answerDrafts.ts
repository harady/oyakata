// What is being written in "Your turn" and not yet sent: a reply to a session (turnAnswer.tsx), and
// an answer of the person's own to an item's question (itemAnswer.tsx).

import { withoutMessage } from './chatDraft.ts'
import { keptWords } from './keptWords.ts'

export const turnDrafts = keptWords('oyakata.turnAnswerDrafts')
export const itemDrafts = keptWords('oyakata.itemAnswerDrafts')

/** The phone's page leaves the computer they were for. */
export const forgetAnswerDrafts = (): void => {
  turnDrafts.clear()
  itemDrafts.clear()
}

const listeners = new Set<(sessionId: string, text: string) => void>()

/** Told of a message that turns out to have gone after all. */
export function onSentAnswer(listener: (sessionId: string, text: string) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** A reply said not to be sent had gone: taken out of the box it was left in, unless it was changed since. */
export function takeSentAnswer(sessionId: string, text: string): void {
  const kept = turnDrafts.get(sessionId)
  const left = kept === undefined ? null : withoutMessage(kept, text)
  if (left) turnDrafts.set(sessionId, left)
  else if (left === '') turnDrafts.delete(sessionId)
  for (const listener of listeners) listener(sessionId, text)
}
