import { useCallback, useEffect, useRef, useState } from 'react'
import { checksMark, linkedPullRequestsShown, type AppState, type LinkedPullRequest, type Session } from '@oyakata/core'
import { CHECKS_RUNNING_LOOK_MS, PULL_REQUEST_LOOK_MS } from '../appHelpers'
import { firstScreen } from '../firstScreen'
import type { RepositoryPullRequest } from './usePullRequests'

/**
 * The pull requests sessions are linked to by address (`oyakata pr link`), to show with each: looked up
 * when the pull requests of the branches are (see usePullRequests.ts), and every minute while checks of
 * one run. Never while the window is hidden.
 */
export function useLinkedPullRequests(
  state: AppState | null,
  pullRequestOf: (s: Session) => { url: string } | undefined,
  pullRequestsOf: (s: Session) => RepositoryPullRequest[],
): (s: Session) => LinkedPullRequest[] {
  const [read, setRead] = useState<Record<string, LinkedPullRequest>>({})
  const running = useRef(false)
  running.current = Object.values(read).some((r) => r.pullRequest.state !== 'merged' && checksMark(r.checks) === 'pending')
  // The newest of each session first: with very many, those are the ones read.
  const urls = state ? [...new Set(state.sessions.flatMap((s) => (s.draft || s.archived ? [] : [...(s.pullRequestLinks ?? [])].reverse())))].join('\n') : ''
  useEffect(() => {
    if (!urls) return
    let live = true
    let last = 0
    const look = () => {
      if (document.hidden || Date.now() - last < (running.current ? CHECKS_RUNNING_LOOK_MS : PULL_REQUEST_LOOK_MS) - 1000) return
      last = Date.now()
      void window.oyakata.linkedPullRequests(urls.split('\n')).then((found) => { if (live) setRead(found) }, () => {})
    }
    const end = firstScreen.after(() => {
      look()
      const timer = setInterval(look, CHECKS_RUNNING_LOOK_MS)
      window.addEventListener('focus', look)
      document.addEventListener('visibilitychange', look)
      return () => {
        clearInterval(timer)
        window.removeEventListener('focus', look)
        document.removeEventListener('visibilitychange', look)
      }
    })
    return () => {
      live = false
      end()
    }
  }, [urls])
  return useCallback((s: Session) => {
    if (!s.pullRequestLinks) return []
    const own = [pullRequestOf(s), ...pullRequestsOf(s).map((o) => o.pr)].flatMap((pr) => pr?.url ?? [])
    return linkedPullRequestsShown(s.pullRequestLinks, read, own)
  }, [read, pullRequestOf, pullRequestsOf])
}
