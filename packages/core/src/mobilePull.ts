// What a phone is shown before it merges or reviews the pull request of a session's branch, and what
// it asks for then. The computer reads the pull request anew for both, and does what was asked only
// while the commit, the branch it goes into and the account are those the person was shown, and merges
// only while nothing holds it back that the screen did not say.

import type { MobileChecks } from './mobile.ts'
import { reviewToSubmit, type ReviewToSubmit } from './pullRequestReview.ts'
import { canAutoMerge, MERGE_METHODS, type MergeBlocker, type MergeMethod, type PullRequestToMerge } from './pullRequests.ts'

/** A pull request as it stands for merging. */
export interface MobileMerge {
  number: number
  url: string
  title: string
  /** The branch it comes from, and the one it goes into. */
  branch: string
  base: string
  head: string
  methods: MergeMethod[]
  /** Merged already. */
  merged?: true
  blocker?: MergeBlocker
  failing?: true
  behind?: true
  /** Auto-merge can be turned on now; `not-allowed`: its repository does not let it. */
  auto?: 'can' | 'not-allowed'
  /** Auto-merge is on, turned on by this person. */
  autoMerge?: { method: MergeMethod; by: string }
  /** Whom GitHub knows this computer as; `own`: who opened it, and can only comment. */
  login: string
  own?: true
  /** Absent when it has none; `unread`: they could not be read. */
  checks?: MobileChecks | 'unread'
}

/** What is asked of it: what the person was shown goes with it. */
export interface MobilePullAsk {
  act: 'merge' | 'auto-on' | 'auto-off'
  number: number
  head: string
  base: string
  login: string
  /** How to merge; not for turning auto-merge off. */
  method?: MergeMethod
  /** The screen said that a check has not passed. */
  failing?: true
}

/** `changed`: it is not what the person was shown any more, and nothing was done. `unknown`: it may have been done. */
export type MobilePullDone = { ok: true; merged: boolean } | { ok: false; why: 'changed' | 'unknown' | 'refused'; error: string }

/** Where a phone reads the pull request of a session's branch as it stands for merging, and asks for the merge. */
export const mobilePullPath = (sessionId: string, number: number): string => `/api/pull?${new URLSearchParams({ session: sessionId, number: String(number) })}`

const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 10_000_000
const isText = (text: unknown, max: number): text is string => typeof text === 'string' && text.length > 0 && text.length <= max

export const parseMobilePullNumber = (text: string | null): number | null => (text && /^\d{1,7}$/.test(text) && isNumber(Number(text)) ? Number(text) : null)

/** What a phone asked for, or null when it is nothing it can ask. */
export function parseMobilePullAsk(raw: unknown): MobilePullAsk | null {
  const { act, number, head, base, login, method, failing } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (act !== 'merge' && act !== 'auto-on' && act !== 'auto-off') return null
  if (!isNumber(number) || !isText(head, 64) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) || !isText(base, 256) || !isText(login, 100)) return null
  if (act === 'auto-off') return { act, number, head, base, login }
  const way = MERGE_METHODS.find((m) => m === method)
  return way ? { act, number, head, base, login, method: way, ...(failing === true ? { failing } : {}) } : null
}

/** A review a phone sends. `again`: it sent one before and never heard what became of it. */
export interface MobileReviewAsk {
  number: number
  login: string
  review: ReviewToSubmit
  again?: true
}

/** What a phone sent as a review: words on the whole, as those on lines are written on the computer. Null when it is none. */
export function parseMobileReview(raw: unknown): MobileReviewAsk | null {
  const { number, login, verdict, body, head, again } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const review = reviewToSubmit({ verdict, body, head, comments: [] })
  return review && isNumber(number) && isText(login, 100) ? { number, login, review, ...(again === true ? { again } : {}) } : null
}

/** What a phone is sent of it; null when GitHub did not say which branches it is of. */
export function mobileMerge(held: { number: number; url: string }, merge: PullRequestToMerge, login: string, checks?: MobileMerge['checks']): MobileMerge | null {
  const { title, head, methods, base, branch, author, blocker, autoMerge } = merge
  if (!base || !branch) return null
  return {
    number: held.number, url: held.url, title, branch, base, head, methods, login,
    ...(author?.toLowerCase() === login.toLowerCase() ? { own: true } : {}),
    ...(merge.merged ? { merged: true } : {}),
    ...(blocker ? { blocker } : {}),
    ...(merge.failing ? { failing: true } : {}),
    ...(merge.behind ? { behind: true } : {}),
    ...(autoMerge ? { autoMerge } : canAutoMerge(merge) ? { auto: 'can' } : blocker === 'blocked' && merge.autoMergeAllowed === false ? { auto: 'not-allowed' } : {}),
    ...(checks ? { checks } : {}),
  }
}

/** Why what was asked is not done: the pull request is not as the person was shown it. */
export function pullChangedSince(asked: Pick<MobilePullAsk, 'act' | 'head' | 'base' | 'login' | 'failing'>, now: Pick<MobileMerge, 'head' | 'base' | 'login' | 'blocker' | 'failing'>): string | null {
  if (now.login.toLowerCase() !== asked.login.toLowerCase()) return 'The GitHub account changed. Look at it again before merging.'
  if (now.base !== asked.base) return 'The pull request goes into another branch now. Look at it again before merging.'
  if (now.head !== asked.head) return 'The pull request has new commits. Look at them before merging.'
  if (asked.act !== 'merge') return null
  // GitHub lets some people merge past what holds others back: not without having been told.
  if (now.blocker === 'checking') return 'GitHub is still working out whether it can merge. Try again in a moment.'
  if (now.blocker) return 'GitHub does not let it merge now. Look at why before merging.'
  if (now.failing && !asked.failing) return 'A check has not passed since. Look at it again before merging.'
  return null
}
