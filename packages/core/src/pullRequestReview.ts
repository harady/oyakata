// A person's own review of a pull request: what is sent to GitHub, how the pull request stands
// before it goes, and whether one whose answer was lost got there all the same.

export type ReviewVerdict = 'comment' | 'approve' | 'request-changes'
export const REVIEW_VERDICTS: readonly ReviewVerdict[] = ['comment', 'approve', 'request-changes']

/** A comment on a line of a file as the pull request leaves it (a kept or an added line), or on those from `start` to it. */
export interface ReviewLineComment {
  path: string
  start?: number
  line: number
  body: string
}

export interface ReviewToSubmit {
  verdict: ReviewVerdict
  body: string
  comments: ReviewLineComment[]
  /** The commit the person looked at: the review is about it, whatever comes after. */
  head: string
}

/** GitHub takes no longer text than about this. */
export const REVIEW_TEXT_MAX = 60_000
export const REVIEW_COMMENTS_MAX = 100
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Whether there is something to send: an approval needs no words, the others do (a comment on a line will do). */
export function reviewHasContent(review: Pick<ReviewToSubmit, 'verdict' | 'body' | 'comments'>): boolean {
  return review.verdict === 'approve' || !!review.body.trim() || review.comments.length > 0
}

/** `asked` as a review that can be sent, or null when it is not one. */
export function reviewToSubmit(asked: unknown): ReviewToSubmit | null {
  const a = (asked && typeof asked === 'object' ? asked : {}) as Record<string, unknown>
  const verdict = REVIEW_VERDICTS.find((v) => v === a.verdict)
  if (!verdict || typeof a.body !== 'string' || a.body.length > REVIEW_TEXT_MAX || typeof a.head !== 'string' || !COMMIT.test(a.head) ||
    !Array.isArray(a.comments) || a.comments.length > REVIEW_COMMENTS_MAX) return null
  const comments: ReviewLineComment[] = []
  for (const item of a.comments as unknown[]) {
    const c = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (typeof c.path !== 'string' || !c.path || c.path.length > 4096 || !Number.isSafeInteger(c.line) || (c.line as number) < 1 ||
      (c.start !== undefined && (!Number.isSafeInteger(c.start) || (c.start as number) < 1 || (c.start as number) >= (c.line as number))) ||
      typeof c.body !== 'string' || !c.body.trim() || c.body.length > REVIEW_TEXT_MAX) return null
    comments.push({ path: c.path, ...(c.start === undefined ? {} : { start: c.start as number }), line: c.line as number, body: c.body.trim() })
  }
  const review = { verdict, body: a.body.trim(), comments, head: a.head }
  return reviewHasContent(review) ? review : null
}

const EVENT: Record<ReviewVerdict, string> = { comment: 'COMMENT', approve: 'APPROVE', 'request-changes': 'REQUEST_CHANGES' }
const STATE: Record<ReviewVerdict, string> = { comment: 'COMMENTED', approve: 'APPROVED', 'request-changes': 'CHANGES_REQUESTED' }

/** What GitHub is sent: everything in one request, so a review is never there in part. */
export function reviewRequest(review: ReviewToSubmit): Record<string, unknown> {
  return {
    commit_id: review.head,
    event: EVENT[review.verdict],
    ...(review.body ? { body: review.body } : {}),
    ...(review.comments.length ? { comments: review.comments.map((c) => ({ path: c.path, ...(c.start === undefined ? {} : { start_line: c.start, start_side: 'RIGHT' }), line: c.line, side: 'RIGHT', body: c.body })) } : {}),
  }
}

/** How a pull request stands for a review: its latest commit, whose it is, who is signed in, and the latest reviews. */
export interface ReviewStanding {
  head: string
  open: boolean
  author: string
  login: string
  /** `comments`: how many it has on lines, and the words of one of them. `commit`: the one it is about; `reply`: it only answers a comment. */
  reviews: { id: number; author: string; state: string; body: string; comments?: { count: number; one: string }; commit?: string; reply?: true }[]
}

export const REVIEW_STANDING_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    headRefOid state author { login }
    reviews(last: 50) { nodes { databaseId state body author { login } commit { oid } comments(first: 1) { totalCount nodes { body replyTo { databaseId } } } } }
  } }
}`

export function parseReviewStanding(answer: unknown): ReviewStanding | null {
  const data = (answer as { data?: { viewer?: { login?: unknown } | null; repository?: { pullRequest?: Record<string, unknown> | null } | null } | null } | null)?.data
  const pull = data?.repository?.pullRequest
  const login = data?.viewer?.login
  if (!pull || typeof login !== 'string' || !login || typeof pull.headRefOid !== 'string' || !COMMIT.test(pull.headRefOid)) return null
  const loginOf = (who: unknown): string => {
    const l = (who as { login?: unknown } | null)?.login
    return typeof l === 'string' ? l : ''
  }
  const commentsOf = (raw: unknown) => {
    const c = raw as { totalCount?: unknown; nodes?: ({ body?: unknown } | null)[] } | null | undefined
    const one = Array.isArray(c?.nodes) ? c.nodes[0]?.body : undefined
    return typeof c?.totalCount === 'number' ? { comments: { count: c.totalCount, one: typeof one === 'string' ? one : '' } } : {}
  }
  const aboutOf = (n: Record<string, unknown>) => {
    const commit = (n.commit as { oid?: unknown } | null | undefined)?.oid
    const first = (n.comments as { nodes?: ({ replyTo?: unknown } | null)[] } | null | undefined)?.nodes?.[0]
    return { ...(typeof commit === 'string' && COMMIT.test(commit) ? { commit } : {}), ...(n.state === 'COMMENTED' && !n.body && first?.replyTo ? { reply: true as const } : {}) }
  }
  const nodes = (pull.reviews as { nodes?: unknown } | null)?.nodes
  return {
    head: pull.headRefOid,
    open: pull.state === 'OPEN',
    author: loginOf(pull.author),
    login,
    reviews: (Array.isArray(nodes) ? nodes : []).flatMap((n: Record<string, unknown> | null) =>
      n && typeof n.databaseId === 'number' ? [{ id: n.databaseId, author: loginOf(n.author), state: String(n.state), body: typeof n.body === 'string' ? n.body : '', ...commentsOf(n.comments), ...aboutOf(n) }] : []),
  }
}

/** The commit the person signed in last reviewed; an answer to a comment is no look at the changes. */
export function lastReviewed(now: ReviewStanding): string | undefined {
  return now.reviews.findLast((r) => r.author.toLowerCase() === now.login.toLowerCase() && r.state !== 'PENDING' && !r.reply && r.commit)?.commit
}

/**
 * A review whose answer was lost: what was there before it was sent. `arrived`: GitHub has it, but
 * where it was written may not have heard so.
 */
export interface UnsureReview {
  before: readonly number[]
  review: ReviewToSubmit
  arrived?: true
}

/** The reviews kept in a file, by pull request; what is not one is left out. */
export function parseUnsureReviews(kept: unknown): Record<string, UnsureReview> {
  if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return {}
  return Object.fromEntries(Object.entries(kept as Record<string, Partial<UnsureReview> | null>).flatMap(([pull, u]) => {
    const review = reviewToSubmit(u?.review)
    return review && Array.isArray(u?.before) ? [[pull, { before: u.before.filter((id) => typeof id === 'number'), review, ...(u.arrived === true ? { arrived: true as const } : {}) }] as const] : []
  }))
}

/** Whether the review that may or may not have gone is among the reviews now. */
export function reviewArrived(unsure: UnsureReview, now: ReviewStanding): boolean {
  const words = (s: string) => s.replace(/\r\n/g, '\n').trim()
  const { comments } = unsure.review
  // A reply to a comment is a review without words to GitHub too: what is on the lines tells them apart.
  const sameLines = (r: ReviewStanding['reviews'][number]) => !r.comments ||
    (r.comments.count === comments.length && (!comments.length || comments.some((c) => words(c.body) === words(r.comments!.one))))
  return now.reviews.some((r) => !unsure.before.includes(r.id) && r.author.toLowerCase() === now.login.toLowerCase() &&
    r.state === STATE[unsure.review.verdict] && words(r.body) === words(unsure.review.body) && sameLines(r))
}

/** Whether two reviews say the same, so that sending the second would only repeat the first. */
export function sameReview(a: ReviewToSubmit, b: ReviewToSubmit): boolean {
  return JSON.stringify(reviewRequest(a)) === JSON.stringify(reviewRequest(b))
}

/** GitHub's own words for why it refused, from the answer it gave (gh prints it). Empty when it gave none. */
export function gitHubRefusal(answer: string): string {
  try {
    const a = JSON.parse(answer) as { message?: unknown; errors?: unknown }
    const errors = (Array.isArray(a.errors) ? a.errors : typeof a.errors === 'string' ? [a.errors] : [])
      .flatMap((e: unknown) => (typeof e === 'string' ? [e] : typeof (e as { message?: unknown } | null)?.message === 'string' ? [(e as { message: string }).message] : []))
    const said = errors.length ? [...new Set(errors)].join(' ') : typeof a.message === 'string' ? a.message : ''
    return said.replace(/\s+/g, ' ').trim().slice(0, 500)
  } catch {
    return ''
  }
}

/** The commit a pull request's list of files was made from: each file's address names it, but a deleted file's names an older one. */
export function filesHead(list: unknown): string | undefined {
  if (!Array.isArray(list)) return undefined
  for (const f of list as ({ contents_url?: unknown; status?: unknown } | null)[]) {
    if (f?.status === 'removed') continue
    const ref = typeof f?.contents_url === 'string' ? /[?&]ref=([0-9a-f]+)$/.exec(f.contents_url)?.[1] : undefined
    if (ref && COMMIT.test(ref)) return ref
  }
  return undefined
}
