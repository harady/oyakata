import { useCallback, useEffect, useState } from 'react'
import { isHere, type AppState, type Session } from '@oyakata/core'
import type { FolderBranch } from '../../../shared/api'
import { WORKTREE_LOOK_MS } from '../appHelpers'
import { firstScreen } from '../firstScreen'
import { HEAD_CHANGED_EVENT } from '../gitHead'

/**
 * Where the pull request of each session is looked for: the repository and branch of its worktree, or,
 * for a session in an ordinary folder on this computer, what that folder has checked out now. Read every
 * few seconds while the window is seen, as anyone may switch the branch there at any time.
 */
export function useFolderBranches(state: AppState | null) {
  const [found, setFound] = useState<Record<string, FolderBranch>>({})
  const folders = state ? [...new Set(state.sessions.flatMap((s) => (s.worktree || s.draft || s.archived || !isHere(s.cwd) ? [] : [s.cwd])))].sort().join('\n') : ''
  useEffect(() => {
    if (!folders) return
    const paths = folders.split('\n')
    let live = true
    let looking = false
    // Asked for during a look: what it finds may be from before.
    let again = false
    const look = () => {
      if (looking) again = true
      if (looking || document.hidden) return
      looking = true
      void window.oyakata.folderBranches(paths).catch(() => null).then((next) => {
        looking = false
        if (!live) return
        if (next) setFound((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
        if (!again) return
        again = false
        look()
      })
    }
    const end = firstScreen.after(() => {
      look()
      const timer = setInterval(look, WORKTREE_LOOK_MS)
      window.addEventListener('focus', look)
      window.addEventListener(HEAD_CHANGED_EVENT, look)
      document.addEventListener('visibilitychange', look)
      return () => {
        clearInterval(timer)
        window.removeEventListener('focus', look)
        window.removeEventListener(HEAD_CHANGED_EVENT, look)
        document.removeEventListener('visibilitychange', look)
      }
    })
    return () => {
      live = false
      end()
    }
  }, [folders])
  return useCallback((s: Session): FolderBranch | undefined => {
    if (s.worktree) return s.worktree.branch ? { root: s.worktree.root, branch: s.worktree.branch } : undefined
    return s.draft || s.archived ? undefined : found[s.cwd]
  }, [found])
}
