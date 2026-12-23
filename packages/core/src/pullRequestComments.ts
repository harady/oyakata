// A comment a person writes on a pull request, or a reply under a comment on its lines: what a phone
// may send, how it is shown there, and how one whose answer was lost is found again before it is
// ever sent twice.

/** Longest words of one comment. */
export const COMMENT_MAX = 8000

/** One on its way: `above` is the newest comment the person had been shown when they first sent these words. */
export interface CommentSent {
  login: string
  body: string
  above: number
  /** The first comment of the thread on a line it answers; none for one on the pull request itself. */
  replyTo?: number
}

/** A comment as it is on GitHub now. */
export interface CommentThere {
  id: number
  login: string
  body: string
  replyTo?: number
}

/** Whether these words of this person are there already, newer than all they had been shown. */
export function commentArrived(sent: CommentSent, there: readonly CommentThere[]): boolean {
  const words = (s: string) => s.replace(/\r\n/g, '\n').trim()
  return there.some((c) => c.id > sent.above && c.replyTo === sent.replyTo &&
    c.login.toLowerCase() === sent.login.toLowerCase() && words(c.body) === words(sent.body))
}

/** What a phone asks to be posted, about the pull request it was shown. */
export type MobileComment = CommentSent & { number: number }

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0

/** A phone's comment as it came, checked; null when it is not one. */
export function parseMobileComment(raw: unknown): MobileComment | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a || typeof a.body !== 'string' || typeof a.login !== 'string' || !isId(a.number)) return null
  const body = a.body.trim()
  if (!body || body.length > COMMENT_MAX || body.includes('\0') || !/^[\w-]{1,100}$/.test(a.login)) return null
  if (a.above !== 0 && !isId(a.above)) return null
  if (a.replyTo !== undefined && !isId(a.replyTo)) return null
  return { number: a.number, body, login: a.login, above: a.above, ...(a.replyTo !== undefined ? { replyTo: a.replyTo } : {}) }
}

/** The comments on one line of a pull request, oldest first. `id` is the first one's, which a reply names. */
export interface MobileThread {
  id: number
  path: string
  line?: number
  rows: { author: string; body: string }[]
}

const MOBILE_THREADS = 10

/** The comments on lines (newest first, as GitHub lists them) by thread, the one last written in first. */
export function mobileThreads(comments: readonly { id: number; replyTo?: number; path: string; line?: number; author: string; body: string }[], cut: (text: string) => string): MobileThread[] {
  const threads = new Map<number, MobileThread>()
  for (const c of comments) {
    const id = c.replyTo ?? c.id
    let thread = threads.get(id)
    if (!thread) threads.set(id, thread = { id, path: c.path, ...(c.line ? { line: c.line } : {}), rows: [] })
    thread.rows.unshift({ author: c.author, body: cut(c.body) })
  }
  return [...threads.values()].slice(0, MOBILE_THREADS)
}
