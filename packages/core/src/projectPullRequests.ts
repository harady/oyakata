// A project's open pull requests in one list: those waiting for the signed-in person's review,
// their own, and the rest, each with how its checks stand. One `gh pr list` call gives all of it
// (the checks come with each pull request), read only when the list is opened.

import { checkStateOf, checksMark, type ChecksMark, type PullRequestCheck } from './pullRequestChecks.ts'

export interface ProjectPullRequest {
  number: number
  title: string
  /** Its page on the web. */
  url: string
  draft: boolean
  /** Who opened it (their GitHub login); empty when GitHub does not say. */
  author: string
  /** Its branch, and the branch it goes into. */
  head: string
  base: string
  updatedAt: string
  /** What the reviewers have decided; absent while none has. */
  review?: 'approved' | 'changes'
  /** The signed-in person is asked to review it. */
  reviewRequested: boolean
  /** The signed-in person opened it. */
  mine: boolean
  /** How its checks stand; null when it has none. */
  checks: ChecksMark
  /** The open pull request whose branch it goes into (a stacked one). */
  stackedOn?: number
}

/** The fields asked of `gh pr list` for the list. */
export const PROJECT_PULL_REQUEST_FIELDS = 'number,title,url,isDraft,author,headRefName,baseRefName,isCrossRepository,updatedAt,reviewDecision,reviewRequests,statusCheckRollup'

/** Pull requests the list holds at most. */
export const PROJECT_PULL_REQUEST_LIMIT = 100

/** A full page from gh pr list can leave checks out. Read that pull request on its own. */
export const fullCheckPage = (rollup: unknown): boolean => Array.isArray(rollup) && rollup.length === 100

const text = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, most) : '')
const loginOf = (v: unknown) => text((v as { login?: unknown } | null)?.login, 100)

/** A check from GitHub's rollup: a check run (its status, then its conclusion) or a commit status (its state). */
function rollupCheck(item: unknown): PullRequestCheck | null {
  if (!item || typeof item !== 'object') return null
  const o = item as Record<string, unknown>
  const name = text(o.name ?? o.context, 200)
  const status = typeof o.status === 'string' ? o.status.toUpperCase() : ''
  const state = status && status !== 'COMPLETED' ? 'pending' : checkStateOf(typeof o.conclusion === 'string' && o.conclusion ? o.conclusion : o.state)
  return name && state ? { name, state } : null
}

/**
 * The open pull requests from `gh pr list --json` output, most recently updated first, each
 * stacked one right under the one it goes into. `me` is the signed-in login (empty when unknown).
 * Anything that cannot be read is left out; a page that is not on GitHub is never kept.
 */
export function parseProjectPullRequests(json: string, me: string, onFullPage?: (number: number) => void): ProjectPullRequest[] {
  let list: unknown
  try {
    list = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const login = me.toLowerCase()
  const read: ProjectPullRequest[] = []
  const seen = new Set<number>()
  const fromFork = new Set<number>()
  for (const item of list.slice(0, PROJECT_PULL_REQUEST_LIMIT)) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const number = typeof o.number === 'number' && Number.isSafeInteger(o.number) && o.number > 0 ? o.number : 0
    const url = typeof o.url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)$/i.exec(o.url)
    if (!number || !url || Number(url[1]) !== number || seen.has(number)) continue
    const head = text(o.headRefName, 250)
    const base = text(o.baseRefName, 250)
    if (!head || !base) continue
    seen.add(number)
    // When gh does not say, it is taken as a fork's: never something to stack on.
    if (o.isCrossRepository !== false) fromFork.add(number)
    const author = loginOf(o.author)
    const decision = typeof o.reviewDecision === 'string' ? o.reviewDecision.toUpperCase() : ''
    const review = decision === 'APPROVED' ? 'approved' as const : decision === 'CHANGES_REQUESTED' ? 'changes' as const : undefined
    const asked = Array.isArray(o.reviewRequests) ? o.reviewRequests.map(loginOf) : []
    const checks = (Array.isArray(o.statusCheckRollup) ? o.statusCheckRollup : []).flatMap((c) => rollupCheck(c) ?? [])
    const partial = fullCheckPage(o.statusCheckRollup)
    if (partial) onFullPage?.(number)
    const mark = checksMark(checks)
    const updated = typeof o.updatedAt === 'string' && Number.isFinite(Date.parse(o.updatedAt)) ? o.updatedAt : ''
    read.push({
      number,
      title: text(o.title, 250),
      url: o.url as string,
      draft: o.isDraft === true,
      author,
      head,
      base,
      updatedAt: updated,
      ...(review ? { review } : {}),
      reviewRequested: !!login && asked.some((a) => a.toLowerCase() === login),
      mine: !!login && author.toLowerCase() === login,
      checks: partial && mark === 'pass' ? null : mark,
    })
  }
  // A fork's branch is not one of this repository's, though it can share a name (a fork's main):
  // nothing goes into it here.
  const byHead = new Map(read.filter((pr) => !fromFork.has(pr.number)).map((pr) => [pr.head, pr]))
  for (const pr of read) {
    const under = byHead.get(pr.base)
    if (under && under !== pr) pr.stackedOn = under.number
  }
  const newest = (a: ProjectPullRequest, b: ProjectPullRequest) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0') || b.number - a.number
  const children = new Map<number, ProjectPullRequest[]>()
  for (const pr of read) if (pr.stackedOn) children.set(pr.stackedOn, [...(children.get(pr.stackedOn) ?? []), pr])
  const out: ProjectPullRequest[] = []
  const placed = new Set<number>()
  const place = (pr: ProjectPullRequest) => {
    if (placed.has(pr.number)) return
    placed.add(pr.number)
    out.push(pr)
    for (const child of (children.get(pr.number) ?? []).sort(newest)) place(child)
  }
  for (const pr of [...read].sort(newest)) if (!pr.stackedOn) place(pr)
  // Branches that go into each other in a ring have no first one; they keep their own order.
  for (const pr of [...read].sort(newest)) if (!placed.has(pr.number)) {
    delete pr.stackedOn
    place(pr)
  }
  return out
}

/** How deep a pull request sits in its stack in the list (0 when it is not stacked). */
export function stackDepth(list: readonly ProjectPullRequest[], pr: ProjectPullRequest): number {
  const byNumber = new Map(list.map((p) => [p.number, p]))
  let depth = 0
  for (let at = pr.stackedOn; at && depth < 10; at = byNumber.get(at)?.stackedOn) depth++
  return depth
}
