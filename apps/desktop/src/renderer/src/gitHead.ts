// What a session's folder has checked out now, for the pane header. Read when the pane shows,
// when the agent's turn starts or ends (it switches branches during a turn, so the end
// shows the new one) and when the window comes back to the front; nothing runs on a timer.

import { useCallback, useEffect, useRef, useState } from 'react'
import { projectKey, type PullRequest, type Session } from '@oyakata/core'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'
import { keepRecent } from './keptRecent'

/** Explain an empty Git view only if the app cannot find Git itself. */
export function useMissingGitHint(check: boolean): string | undefined {
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!check) return
    let live = true
    void window.oyakata.gitMissing().then((absent) => { if (live) setMissing(absent) })
    return () => { live = false }
  }, [check])
  return check && missing ? t('Git was not found. Install Git, then quit Oyakata completely and open it again.') : undefined
}

/** Said when the app itself changed what is checked out, so every place naming it reads again. */
export const HEAD_CHANGED_EVENT = 'oyakata:git-head-changed'
/** Said when a pull request was made in the app, so that its session's row shows it at once. */
export const PULL_REQUEST_MADE_EVENT = 'oyakata:pull-request-made'
/** Asks the Changes panel of a folder (the event's detail) to open its list of branches. */
export const OPEN_BRANCHES_EVENT = 'oyakata:open-branches'
/** Asked from Changes once a push is done: the sidebar opens its merge dialog for this pull request. */
export const MERGE_PULL_REQUEST_EVENT = 'oyakata:merge-pull-request'
export type MergePullRequestAsk = { folder: string; branch: string; pr: PullRequest }
/** The items' page asks for one's screen (the sidebar holds it, with what can be done there). `branch`: empty where it is not known, and it cannot be merged from the screen. */
export const SHOW_PULL_REQUEST_EVENT = 'oyakata:show-pull-request'
export type ShowPullRequestAsk = { root: string; branch: string; pr: PullRequest }
/** One was changed from that screen: the items' page reads again. */
export const PULL_REQUEST_CHANGED_EVENT = 'oyakata:pull-request-changed'

const lastHeads = new Map<string, GitHead | null>()
const HEADS_KEPT = 12

export function useGitHead(folder: string | undefined, busy: boolean) {
  const [current, setCurrent] = useState<{ folder: string; head: GitHead | null }>()
  const latestRead = useRef(0)
  const readHead = useCallback(async (): Promise<GitHead | null> => {
    if (!folder) return null
    const request = ++latestRead.current
    try {
      const next = await window.oyakata.gitHead(folder)
      if (request !== latestRead.current) return null
      setCurrent((was) => (
        was?.folder === folder && JSON.stringify(was.head) === JSON.stringify(next) ? was : { folder, head: next }
      ))
      return next
    } catch {
      // An initial lookup that rejected has finished too. Keep a known checkout on a later failure.
      if (request === latestRead.current) setCurrent((was) => was?.folder === folder ? was : { folder, head: null })
      return null
    }
  }, [folder])
  useEffect(() => { void readHead() }, [readHead, busy])
  useEffect(() => {
    if (!folder) return
    // Coming back to the front can say so twice at once (focus, then visibility): the second,
    // right after the first, is dropped.
    let lastBack = 0
    const back = (e: Event) => {
      // Going to the back says nothing new. (Focus says the window is in front by itself.)
      if (e.type === 'visibilitychange' && document.hidden) return
      const now = Date.now()
      const twice = now - lastBack < 200
      lastBack = now
      if (!twice) void readHead()
    }
    // Not for this folder alone: a pane in a subfolder shows the same checkout.
    const changed = () => void readHead()
    window.addEventListener(HEAD_CHANGED_EVENT, changed)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener(HEAD_CHANGED_EVENT, changed)
      latestRead.current++
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [folder, readHead])
  // Until it is read anew, what it was when the folder was last shown: nothing below it then moves.
  if (folder && current?.folder === folder) keepRecent(lastHeads, folder, current.head, HEADS_KEPT)
  const head = current?.folder === folder ? current?.head ?? null : (folder ? lastHeads.get(folder) : null) ?? null
  return { head, readHead, missing: current?.folder === folder && current?.head === null }
}

/** Read each represented repository once when filtering, and again when the window regains focus. */
export function useDetachedWorktreePaths(sessions: readonly Session[], enabled: boolean) {
  const platform = window.oyakata.platform
  const folders = new Map<string, string>()
  if (enabled) {
    for (const session of sessions) {
      const root = session.worktree?.root
      if (root) folders.set(projectKey(root, platform), root)
    }
  }
  const roots = JSON.stringify([...folders.values()].sort())
  const [found, setFound] = useState<ReadonlySet<string>>()
  useEffect(() => {
    if (!enabled) {
      setFound(undefined)
      return
    }
    let live = true
    let revision = 0
    const read = async () => {
      const request = ++revision
      const paths = new Set<string>()
      for (const root of JSON.parse(roots) as string[]) {
        const result = await window.oyakata.listWorktrees(root).catch(() => null)
        if (!live || request !== revision) return
        for (const tree of result?.worktrees ?? []) {
          if (!tree.branch) paths.add(projectKey(tree.path, platform))
        }
      }
      if (live && request === revision) setFound(paths)
    }
    void read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [enabled, platform, roots])
  return enabled ? found : undefined
}

/** The words for a checkout: the branch, or where it is left without one. */
export function headLabel(head: GitHead): string {
  if ('branch' in head) return head.branch
  return head.at ? t('{ref} (no branch)', { ref: head.at }) : t('{commit} (no branch)', { commit: head.commit })
}

/** The longer words, for the tooltip. */
export function headDetail(head: GitHead): string {
  if ('branch' in head) return t('On the branch {branch}', { branch: head.branch })
  return head.at
    ? t('No branch checked out (a detached HEAD), at {ref}: commit {commit}', { ref: head.at, commit: head.commit })
    : t('No branch checked out (a detached HEAD), at commit {commit}', { commit: head.commit })
}
