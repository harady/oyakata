import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { activeWorkbench, CHECKS_MOST, isHere, panesOf, type AppState, type PullRequest, type PullRequestCheck, type Session } from '@oyakata/core'
import { CHECKS_RUNNING_LOOK_MS, openPullRequests, PULL_REQUEST_LOOK_MS } from '../appHelpers'
import { firstScreen } from '../firstScreen'
import { PULL_REQUEST_MADE_EVENT } from '../gitHead'
import { useFolderBranches } from './useFolderBranches'

/** One repository a session works in, with the pull request of its branch there. */
export interface RepositoryPullRequest {
  root: string
  path: string
  branch: string
  pr: PullRequest | undefined
}

export function usePullRequests(state: AppState | null, stateRef: RefObject<AppState | null>) {
  // The pull requests of the sessions' branches (of a worktree, or what an ordinary folder has checked out):
  // looked up once the first screen is there (see firstScreen.ts), every two minutes and when the
  // window comes back, never while hidden.
  const branchOf = useFolderBranches(state)
  const branchOfRef = useRef(branchOf)
  branchOfRef.current = branchOf
  const [pulls, setPulls] = useState<Record<string, Record<string, PullRequest>>>({})
  const [looked, setLooked] = useState(false)
  const readChecksRef = useRef<(items: { root: string; number: number }[]) => void>(() => {})
  // The pull requests people tied to sessions by hand: sent with every lookup, and a change looks again.
  const links = state ? state.sessions.flatMap((s) => (s.worktree?.branch && s.worktree.pullRequest && !s.draft ? [{ root: s.worktree.root, branch: s.worktree.branch, number: s.worktree.pullRequest }] : [])) : []
  const linksKey = JSON.stringify(links)
  const linksRef = useRef(links)
  linksRef.current = links
  const pullRoots = state ? [...new Set(state.sessions.flatMap((s) => (s.draft ? [] : [...(branchOf(s) ? [branchOf(s)!.root] : []), ...(s.worktree?.branch ? s.worktree.others ?? [] : []).map((o) => o.root)])))].sort().join('\n') : ''
  useEffect(() => {
    if (!pullRoots) return
    const roots = pullRoots.split('\n')
    let live = true
    let last = 0
    // The timer may come a moment early: without the second, every other look would be skipped.
    const look = (force: boolean) => {
      if (document.hidden || (!force && Date.now() - last < PULL_REQUEST_LOOK_MS - 1000)) return
      last = Date.now()
      void window.oyakata.pullRequests(roots, linksRef.current).then((found) => {
        if (!live) return
        setPulls(found)
        setLooked(true)
        // With them, the checks of the open ones (only those of sessions' branches).
        readChecksRef.current(openPullRequests(stateRef.current?.sessions ?? [], found, branchOfRef.current))
      })
    }
    const end = firstScreen.after(() => {
      look(true)
      const timer = setInterval(() => look(false), PULL_REQUEST_LOOK_MS)
      const onBack = () => look(false)
      const onMade = () => look(true)
      window.addEventListener('focus', onBack)
      document.addEventListener('visibilitychange', onBack)
      window.addEventListener(PULL_REQUEST_MADE_EVENT, onMade)
      // Which repository a folder on another machine is of is known once that machine is reached.
      const stop = roots.every(isHere) ? undefined : window.oyakata.onFoldersElsewhere(() => look(true))
      return () => {
        stop?.()
        clearInterval(timer)
        window.removeEventListener('focus', onBack)
        document.removeEventListener('visibilitychange', onBack)
        window.removeEventListener(PULL_REQUEST_MADE_EVENT, onMade)
      }
    })
    return () => {
      live = false
      end()
    }
  }, [pullRoots, linksKey])
  const pullRequestOf = useCallback((s: Session) => {
    const at = branchOf(s)
    const pr = at && pulls[at.root]?.[at.branch]
    // In an ordinary folder, only one known to be of the branch there: anyone may have a branch of that name.
    return s.worktree || pr?.own ? pr : undefined
  }, [pulls, branchOf])
  /** The pull request in each repository of a session that works in several, its own first; none for any other session. */
  const pullRequestsOf = useCallback((s: Session): RepositoryPullRequest[] => {
    const own = s.worktree
    return own?.branch && own.others?.length ? [own, ...own.others].map(({ root, path, branch }) => ({ root, path, branch, pr: pulls[root]?.[branch] })) : []
  }, [pulls])
  // The checks (CI) of the open ones, read with them; while some run and the session is shown in a
  // pane here, every minute too. Never while the window is hidden.
  const [checks, setChecks] = useState<Record<string, PullRequestCheck[]>>({})
  const readChecks = useCallback((items: { root: string; number: number }[]) => {
    if (items.length) void window.oyakata.pullRequestChecks(items).then((found) =>
      setChecks((before) => {
        // One asked for and left out cannot be read now and is no longer kept: what was shown is not current.
        const next = { ...before, ...found }
        for (const { root, number } of items.slice(0, CHECKS_MOST)) if (!(`${root}\n${number}` in found)) delete next[`${root}\n${number}`]
        return next
      }))
  }, [])
  const checksOf = useCallback((s: Session) => {
    const pr = pullRequestOf(s)
    const at = branchOf(s)
    return pr && at ? checks[`${at.root}\n${pr.number}`] : undefined
  }, [pullRequestOf, branchOf, checks])
  const checksAt = useCallback((root: string, number: number) => checks[`${root}\n${number}`], [checks])
  const shownHereIds = state ? new Set(panesOf(activeWorkbench(state).layout).flatMap((pane) => (pane.sessionId ? [pane.sessionId] : []))) : new Set<string>()
  const runningChecks = state
    ? openPullRequests(state.sessions, pulls, branchOf, shownHereIds)
        .map((i) => `${i.root}\n${i.number}`)
        .filter((key) => checks[key]?.some((c) => c.state === 'pending'))
        .sort()
        .join('\t')
    : ''
  readChecksRef.current = readChecks
  useEffect(() => {
    if (!runningChecks) return
    const items = runningChecks.split('\t').map((key) => ({ root: key.slice(0, key.lastIndexOf('\n')), number: Number(key.slice(key.lastIndexOf('\n') + 1)) }))
    const timer = setInterval(() => {
      if (!document.hidden) readChecks(items)
    }, CHECKS_RUNNING_LOOK_MS)
    return () => clearInterval(timer)
  }, [runningChecks, readChecks])
  /** Whether they were read since this page opened (or there is none to read): before, none found says nothing. */
  const pullRequestsRead = !!state && (looked || !pullRoots)
  return { setPulls, pullRequestsRead, branchOf, pullRequestOf, pullRequestsOf, checksOf, checksAt, readChecks }
}
