// The pull requests a session made outside its own branch: in another repository, or from a session
// that is in no worktree. Nothing about the session says they are its own, so its agent does, with
// `oyakata pr link <address>`. They are kept with the session by their addresses on GitHub.

import type { AppState } from './index.ts'
import type { PullRequest } from './pullRequests.ts'
import { checksMark, pullRequestRepository, type ChecksAnswer, type PullRequestCheck } from './pullRequestChecks.ts'

/** Kept for one session at most: the newest. */
export const PULL_REQUEST_LINKS_MOST = 20

/** What GitHub says of one. */
export type LinkedPullRequest = Pick<ChecksAnswer, 'mergeable' | 'review' | 'updatedAt'> & { pullRequest: PullRequest; checks: PullRequestCheck[] | undefined }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The address of a pull request's page on github.com, without what follows it (a tab, a comment, a query); null for any other. */
export function pullRequestAddress(text: unknown): string | null {
  const m = typeof text === 'string' && text.length <= 2048 ? /^(https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/[1-9]\d{0,9})(?:[/?#]\S*)?$/i.exec(text.trim()) : null
  return m && pullRequestRepository(m[1]!) ? m[1]! : null
}

/** "owner/name#12", as GitHub writes one from elsewhere. */
export function pullRequestName(url: string): string {
  const repo = pullRequestRepository(url)
  return repo ? `${repo.owner}/${repo.name}#${url.slice(url.lastIndexOf('/') + 1)}` : url
}

/** The links as stored, or undefined when there is none that can be used. */
export function cleanPullRequestLinks(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const links: string[] = []
  for (const item of raw) {
    const url = pullRequestAddress(item)
    if (url && !links.some((l) => same(l, url))) links.push(url)
  }
  return links.length ? links.slice(-PULL_REQUEST_LINKS_MOST) : undefined
}

function withLinks(state: AppState, id: string, change: (links: string[]) => string[]): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id) return s
      const { pullRequestLinks: before, ...rest } = s
      const links = cleanPullRequestLinks(change(before ?? []))
      return links ? { ...rest, pullRequestLinks: links } : rest
    }),
  }
}

/** Ties a pull request to a session by its address. The newest is last; one tied already becomes the newest. */
export function linkPullRequest(state: AppState, id: string, url: string): AppState {
  return withLinks(state, id, (links) => [...links.filter((l) => !same(l, url)), url])
}

export function unlinkPullRequest(state: AppState, id: string, url: string): AppState {
  return withLinks(state, id, (links) => links.filter((l) => !same(l, url)))
}

/** Whether all of them are known to be merged or closed: one not read yet, or that cannot be read, may be open. */
export function linkedPullRequestsOver(links: readonly string[] | undefined, read: Readonly<Record<string, LinkedPullRequest>>): boolean {
  return (links ?? []).every((l) => ['merged', 'closed'].includes(read[l.toLowerCase()]?.pullRequest.state ?? ''))
}

/** Of several open pull requests shown as one, the one whose checks stand worst: failing, then running, then passed. */
export function worstChecked<T extends { pr: PullRequest; checks: readonly PullRequestCheck[] | undefined }>(of: readonly T[]): T | undefined {
  const open = of.filter(({ pr }) => pr.state === 'open' || pr.state === 'draft')
  return (['fail', 'pending', 'pass'] as const).flatMap((mark) => open.filter((o) => checksMark(o.checks) === mark))[0]
}

/**
 * Of what was read of a session's links, those to show with it: the ones still open, or with none open
 * the newest. `own`: the addresses of its branch's pull requests, which are shown already.
 */
export function linkedPullRequestsShown(links: readonly string[] | undefined, read: Readonly<Record<string, LinkedPullRequest>>, own: readonly string[] = []): LinkedPullRequest[] {
  const known = (links ?? []).filter((l) => !own.some((o) => same(o, l))).flatMap((l) => read[l.toLowerCase()] ?? [])
  const open = known.filter(({ pullRequest: pr }) => pr.state === 'open' || pr.state === 'draft')
  return open.length ? open : own.length ? [] : known.slice(-1)
}
