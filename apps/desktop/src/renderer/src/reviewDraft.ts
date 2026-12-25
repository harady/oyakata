import type { ReviewVerdict } from '@oyakata/core'

/** A comment on a line, with the line's words when it was written: how it is known that the line is still the same. */
export interface DraftComment { id: string; path: string; line: number; text: string; body: string }
/** What is in a comment's box and was not saved: a new comment, or other words for one of the review (`of`). */
export interface Unsaved extends DraftComment { of?: string }
export interface Draft { verdict: ReviewVerdict; body: string; comments: DraftComment[]; unsaved: Unsaved[] }

/** Whether leaving it out would lose anything: an empty box, or one with the words as they were, holds nothing. */
export const hasWords = ({ comments }: Draft, u: Unsaved): boolean => u.of ? u.body !== comments.find((c) => c.id === u.of)?.body : !!u.body.trim()

/** A second window can still edit the draft while the first is sending it. */
export function afterReviewSent(draft: Draft, was: Draft): Draft {
  const comments = draft.comments.filter((c) => !was.comments.some((s) => s.id === c.id && s.body === c.body))
  const unsaved: Unsaved[] = []
  for (const u of draft.unsaved) {
    if (!u.of || comments.some((c) => c.id === u.of)) unsaved.push(u)
    else if (hasWords(draft, u) && u.body.trim()) {
      // Its original has gone to the review. Keep the new words as a separate, unfinished comment.
      const { of: _original, ...edit } = u
      unsaved.push(edit)
    }
  }
  return { verdict: 'comment', body: draft.body === was.body ? '' : draft.body, comments, unsaved }
}
