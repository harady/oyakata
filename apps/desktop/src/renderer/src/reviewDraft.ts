import { suggestionFor, type ReviewVerdict } from '@oyakata/core'

/**
 * A comment on a line, or on those from `start` to it, with their words when it was written: how it is
 * known that they are still the same.
 */
export interface DraftComment { id: string; path: string; start?: number; line: number; text: string; body: string }
/** What is in a comment's box and was not saved: a new comment, or other words for one of the review (`of`). */
export interface Unsaved extends DraftComment { of?: string }
export interface Draft { verdict: ReviewVerdict; body: string; comments: DraftComment[]; unsaved: Unsaved[] }

/** The lines a comment is on: the file and their numbers. */
export const placeOf = ({ path, start, line }: Pick<DraftComment, 'path' | 'start' | 'line'>): string => `${path}:${start === undefined ? line : `${start}-${line}`}`

/** These lines of a file, as what a comment is on. */
export function onLines(path: string, lines: readonly { newNo?: number; text: string }[]): Pick<DraftComment, 'path' | 'start' | 'line' | 'text'> {
  const [first, last] = [lines[0]!.newNo!, lines.at(-1)!.newNo!]
  return { path, ...(first < last ? { start: first } : {}), line: last, text: lines.map((l) => l.text).join('\n') }
}

/** A comment being written, moved to these lines: a suggestion not changed yet is of them too. */
export function movedTo(u: Unsaved, to: Pick<DraftComment, 'path' | 'start' | 'line' | 'text'>): Unsaved {
  const { start: _start, ...rest } = u
  return { ...rest, ...to, body: u.body.replace(suggestionFor(u.text), () => suggestionFor(to.text)) }
}

/** Whether the lines it is on still say what they did; `lines` are the file's, by number. */
export function sameLines(c: DraftComment, lines: ReadonlyMap<number, string> | undefined): boolean {
  const now: (string | undefined)[] = []
  for (let n = c.start ?? c.line; n <= c.line; n++) {
    if (!lines?.has(n)) return false
    now.push(lines.get(n))
  }
  return now.join('\n') === c.text
}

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
