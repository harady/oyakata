import { useEffect, useRef } from 'react'
import type { PullRequest, Session, SessionStatus } from '@oyakata/core'

/**
 * Sessions whose branch's pull request is merged or closed and that are waiting for a prompt:
 * the ones the "put away finished pull requests" setting puts away. A session still working,
 * blocked on a question, or not started is left alone, and so is one outside a worktree.
 */
export function finishedPullRequestSessions(
  sessions: readonly Session[],
  pullRequestOf: (session: Session) => PullRequest | undefined,
  statusOf: (id: string) => SessionStatus | undefined,
  mayBeWorking: (id: string) => boolean,
  pullRequestsOf: (session: Session) => readonly { pr: PullRequest | undefined }[] = () => [],
  linkedPullRequestsOf: (session: Session) => readonly { pullRequest: PullRequest }[] = () => [],
): Session[] {
  return sessions.filter((session) => {
    if (session.archived || session.draft || !session.worktree?.branch) return false
    const pr = pullRequestOf(session)
    if (!pr || (pr.state !== 'merged' && pr.state !== 'closed')) return false
    // Working in several repositories, it is not finished while one of them is still open.
    if (pullRequestsOf(session).some((o) => o.pr?.state === 'open' || o.pr?.state === 'draft')) return false
    if (linkedPullRequestsOf(session).some((o) => o.pullRequest.state === 'open' || o.pullRequest.state === 'draft')) return false
    return statusOf(session.id) === 'waiting' && !mayBeWorking(session.id)
  })
}

/**
 * Puts such sessions away when the setting is on. A worktree with changes that are not committed
 * keeps its session (the files stay either way, but the work is not finished), and a session is
 * looked at again after the check, as the agent may have started something meanwhile. Sessions that
 * share the worktree are each judged on their own.
 */
export function useArchiveFinishedPullRequests(input: {
  enabled: boolean
  sessions: readonly Session[] | undefined
  pullRequestOf: (session: Session) => PullRequest | undefined
  pullRequestsOf: (session: Session) => readonly { pr: PullRequest | undefined }[]
  linkedPullRequestsOf: (session: Session) => readonly { pullRequest: PullRequest }[]
  statusOf: (id: string) => SessionStatus | undefined
  mayBeWorking: (id: string) => boolean
  archive: (sessions: Session[]) => void
}): void {
  const latest = useRef(input)
  latest.current = input
  const busy = useRef(false)
  const { enabled, sessions, pullRequestOf, pullRequestsOf, linkedPullRequestsOf, statusOf, mayBeWorking } = input
  // Looked at again when the set of candidates changes or the pull requests are read anew (that
  // retries a worktree that had changes), not on every change of the state.
  const key = enabled && sessions ? finishedPullRequestSessions(sessions, pullRequestOf, statusOf, mayBeWorking, pullRequestsOf, linkedPullRequestsOf).map((s) => s.id).join(',') : ''
  useEffect(() => {
    if (!key || busy.current) return
    const pick = () => {
      const now = latest.current
      return finishedPullRequestSessions(now.sessions ?? [], now.pullRequestOf, now.statusOf, now.mayBeWorking, now.pullRequestsOf, now.linkedPullRequestsOf)
    }
    const found = pick()
    if (!found.length) return
    busy.current = true
    void (async () => {
      try {
        const clean: Session[] = []
        for (const session of found) {
          const tree = session.worktree
          if (!tree) continue
          const dirty = await Promise.all([tree, ...(tree.others ?? [])].map((o) => window.oyakata.worktreeHasChanges(o.root, o.path).catch(() => true)))
          if (!dirty.includes(true)) clean.push(session)
        }
        const still = new Set(pick().map((s) => s.id))
        const away = clean.filter((s) => still.has(s.id))
        if (away.length) latest.current.archive(away)
      } finally {
        busy.current = false
      }
    })()
  }, [key, pullRequestOf])
}
