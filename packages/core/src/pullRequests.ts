// The pull request of a session's branch, as the GitHub CLI reports it
// (`gh pr list --state all --json headRefName,number,state,isDraft,url,updatedAt`),
// so the session list can say whether its work is in review, merged or closed.

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

export interface PullRequest {
  number: number
  state: PullRequestState
  /** Its page on the web. */
  url: string
}

/** The fields asked of `gh pr list`. */
export const PULL_REQUEST_FIELDS = 'headRefName,number,state,isDraft,url,updatedAt'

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
    best[branch] = { number, state, url, updatedAt }
  }
  return Object.fromEntries(Object.entries(best).map(([branch, { number, state, url }]) => [branch, { number, state, url }]))
}
