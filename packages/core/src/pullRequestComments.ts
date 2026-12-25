// A comment a person writes on a pull request, or a reply under a comment on its lines: what a phone
// may send, how it is shown there, and how one whose answer was lost is found again before it is
// ever sent twice.

import type { SuggestionRange } from './reviewSuggestion.ts'
import { phonePathHidden } from './mobileFiles.ts'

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
  /** The lines of the diff up to the one it is about, each with its mark. */
  under?: string[]
  /** Marked as resolved on GitHub. */
  resolved?: true
  rows: { author: string; body: string; suggestion?: SuggestionRange; at?: string }[]
}

const LINES_UNDER = 4
const LINE_CUT = 300

/** The last lines of a piece of a diff, as a comment on its last line is read with. */
export function linesUnder(hunk: string): string[] | undefined {
  const lines = hunk.split(/\r?\n/).filter((l) => /^[ +-]/.test(l)).slice(-LINES_UNDER)
  return lines.length ? lines.map((l) => (l.length > LINE_CUT ? `${l.slice(0, LINE_CUT)}…` : l)) : undefined
}

/** Asks for whether each thread on lines is resolved, which GitHub tells only here: a thread is known by its first comment. */
export const RESOLVED_THREADS_QUERY = 'query($owner:String!,$repo:String!,$number:Int!) { repository(owner:$owner,name:$repo) { pullRequest(number:$number) {' +
  ' reviewThreads(last:100) { nodes { id isResolved comments(first:1) { nodes { databaseId } } } } } } }'

/** The answer to it (its nodes), by first comment; null when it is not one. */
export function parseResolvedThreads(raw: unknown): Map<number, boolean> | null {
  if (!Array.isArray(raw)) return null
  return new Map(raw.flatMap((node): [number, boolean][] => {
    const thread = node as { isResolved?: unknown; comments?: { nodes?: ({ databaseId?: unknown } | null)[] } } | null
    const id = thread?.comments?.nodes?.[0]?.databaseId
    return isId(id) && typeof thread?.isResolved === 'boolean' ? [[id, thread.isResolved]] : []
  }))
}

/** Comments on lines (newest first, as GitHub lists them) by thread: the one last written in first, and in each the oldest first. `id` is the first one's, which a reply names, also where only answers to it were read. */
export function commentThreads<T extends { id: number; replyTo?: number }>(comments: readonly T[]): { id: number; comments: T[] }[] {
  const threads = new Map<number, T[]>()
  for (const c of comments) {
    const id = c.replyTo ?? c.id
    const had = threads.get(id)
    if (had) had.unshift(c)
    else threads.set(id, [c])
  }
  return [...threads].map(([id, comments]) => ({ id, comments }))
}

/** GitHub's own name for the thread begun with this comment, and whether it is resolved, from the same answer; null when it is not there. */
export function threadOf(raw: unknown, comment: number): { id: string; resolved: boolean } | null {
  for (const node of Array.isArray(raw) ? raw : []) {
    const thread = node as { id?: unknown } | null
    const resolved = parseResolvedThreads([node])?.get(comment)
    if (resolved !== undefined && typeof thread?.id === 'string' && /^[A-Za-z0-9_=-]{1,200}$/.test(thread.id)) return { id: thread.id, resolved }
  }
  return null
}

/** The comments on lines (newest first, as GitHub lists them) by thread, the one last written in first. */
export function mobileThreads(comments: readonly { id: number; replyTo?: number; path: string; line?: number; author: string; body: string; suggestion?: SuggestionRange; at?: string; under?: string[] }[], cut: (text: string) => string, resolved?: ReadonlyMap<number, boolean>): MobileThread[] {
  return commentThreads(comments).map(({ id, comments: [first, ...rest] }) => ({
    id, path: first!.path, ...(first!.line ? { line: first!.line } : {}), ...(resolved?.get(id) ? { resolved: true } : {}),
    // The oldest read says it best, as the thread was begun there. Not of a file a phone does not get (see phonePathHidden).
    ...(first!.under && !phonePathHidden(first!.path) ? { under: first!.under } : {}),
    rows: [first!, ...rest].map((c) => ({ author: c.author, body: cut(c.body),
      ...(c.suggestion && !phonePathHidden(c.path) && cut(c.body) === c.body ? { suggestion: c.suggestion } : {}), ...(c.at ? { at: c.at } : {}) })),
  }))
}
