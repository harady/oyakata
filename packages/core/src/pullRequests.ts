// The pull request of a session's branch, as the GitHub CLI reports it
// (`gh pr list --state all --json headRefName,number,state,isDraft,url,updatedAt`),
// so the session list can say whether its work is in review, merged or closed.

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

export interface PullRequest {
  number: number
  state: PullRequestState
  /** Its page on the web. */
  url: string
  title?: string
}

/** The fields asked of `gh pr list`. */
export const PULL_REQUEST_FIELDS = 'headRefName,number,state,isDraft,url,updatedAt,title'

/**
 * Each branch's pull request, from `gh pr list` output: one that is still open (or a draft)
 * before any closed one, then the most recently updated. Anything that cannot be read is
 * left out; a page that is not on the web (not https) is never kept.
 */
export function parsePullRequests(json: string): Record<string, PullRequest> {
  let list: unknown
  try {
    list = JSON.parse(json)
  } catch {
    return {}
  }
  if (!Array.isArray(list)) return {}
  const best: Record<string, PullRequest & { updatedAt: number }> = {}
  const titleOf = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200) : '')
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const branch = typeof o.headRefName === 'string' ? o.headRefName : ''
    const url = typeof o.url === 'string' && /^https:\/\/[^\s]+$/.test(o.url) ? o.url : ''
    const number = typeof o.number === 'number' && Number.isInteger(o.number) && o.number > 0 ? o.number : 0
    const raw = typeof o.state === 'string' ? o.state.toUpperCase() : ''
    const state: PullRequestState | null = raw === 'OPEN' ? (o.isDraft === true ? 'draft' : 'open') : raw === 'MERGED' ? 'merged' : raw === 'CLOSED' ? 'closed' : null
    if (!branch || !url || !number || !state) continue
    const updatedAt = typeof o.updatedAt === 'string' ? Date.parse(o.updatedAt) || 0 : 0
    const seen = best[branch]
    const live = (s: PullRequestState) => s === 'open' || s === 'draft'
    if (seen && (live(seen.state) !== live(state) ? live(seen.state) : seen.updatedAt >= updatedAt)) continue
    const title = titleOf(o.title)
    best[branch] = { number, state, url, updatedAt, ...(title ? { title } : {}) }
  }
  return Object.fromEntries(Object.entries(best).map(([branch, { updatedAt: _at, ...pr }]) => [branch, pr]))
}

/**
 * The pull request a person names to work on: "#42", "42", its page's address, or the command
 * that checks it out (`gh pr checkout 42`). Its number, and the repository an address names
 * (`owner/name`, in small letters). Null for anything else.
 */
export function pullRequestAsked(text: unknown): { number: number; repo?: string } | null {
  if (typeof text !== 'string') return null
  const t = text.trim()
  const number = (s: string) => {
    const n = Number(s)
    return Number.isInteger(n) && n > 0 && n < 10_000_000 ? n : null
  }
  const plain = /^#?(\d{1,7})$/.exec(t) ?? /^gh\s+pr\s+checkout\s+#?(\d{1,7})(?:\s|$)/.exec(t)
  if (plain) {
    const n = number(plain[1]!)
    return n ? { number: n } : null
  }
  const page = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})(?:[/?#]\S*)?$/i.exec(t)
  if (page) {
    const n = number(page[2]!)
    return n ? { number: n, repo: page[1]!.toLowerCase() } : null
  }
  return null
}

/** A pull request to work on, as `gh pr view` gives it. */
export interface PullRequestToWorkOn {
  number: number
  title: string
  state: PullRequestState
  url: string
  /** Its branch, as named in the repository it comes from. */
  branch: string
  /** It comes from another repository (a fork): its branch is not on this one's remote. */
  fork: boolean
  /** The repository it is in (`owner/name`, in small letters), from its page's address. */
  repo: string
}

/** The fields asked of `gh pr view`. */
export const PULL_REQUEST_VIEW_FIELDS = 'number,title,state,isDraft,url,headRefName,isCrossRepository'

/** A pull request from `gh pr view` output; null when it cannot be read as one. */
export function parsePullRequestView(json: string): PullRequestToWorkOn | null {
  let o: unknown
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const v = o as Record<string, unknown>
  const number = typeof v.number === 'number' && Number.isInteger(v.number) && v.number > 0 ? v.number : 0
  const page = typeof v.url === 'string' ? /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+$/i.exec(v.url) : null
  const branch = typeof v.headRefName === 'string' && /^[\w./-]{1,200}$/.test(v.headRefName) && !v.headRefName.includes('..') ? v.headRefName : ''
  const raw = typeof v.state === 'string' ? v.state.toUpperCase() : ''
  const state: PullRequestState | null = raw === 'OPEN' ? (v.isDraft === true ? 'draft' : 'open') : raw === 'MERGED' ? 'merged' : raw === 'CLOSED' ? 'closed' : null
  if (!number || !page || !branch || !state) return null
  const title = typeof v.title === 'string' ? v.title.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200) : ''
  return { number, title, state, url: v.url as string, branch, fork: v.isCrossRepository === true, repo: page[1]!.toLowerCase() }
}
