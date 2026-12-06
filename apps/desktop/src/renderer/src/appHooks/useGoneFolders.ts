import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, Session } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { sessionFolder, WORKTREE_LOOK_MS } from '../appHelpers'

export function useGoneFolders(state: AppState | null) {
  // Sessions' folders that are not there: a worktree taken away outside the app (`git worktree
  // remove`), a folder moved or renamed, a drive not connected. Looked for at the start,
  // whenever the window comes back to the front, and every few seconds.
  const [goneFolders, setGoneFolders] = useState<ReadonlySet<string>>(new Set())
  const folderPaths = state ? [...new Set(state.sessions.flatMap((s) => (s.draft || s.archived ? [] : [sessionFolder(s)])))].sort().join('\n') : ''
  useEffect(() => {
    const paths = folderPaths ? folderPaths.split('\n') : []
    let live = true
    // One look at a time; none while the window is hidden (it looks again when it comes back).
    let looking = false
    const look = () => {
      if (looking || document.hidden) return
      looking = true
      void window.oyakata.missingFolders(paths).then((gone) => {
        looking = false
        if (!live) return
        setGoneFolders((before) => (before.size === gone.length && gone.every((g) => before.has(g)) ? before : new Set(gone)))
      })
    }
    look()
    if (!paths.length) return
    const timer = setInterval(look, WORKTREE_LOOK_MS)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    const stop = terminals.onStatus((_id, status) => status === 'exited' && look())
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
      stop()
    }
  }, [folderPaths])
  const folderGone = useCallback((s: Session) => !s.draft && goneFolders.has(sessionFolder(s)), [goneFolders])
  // A session whose folder comes back (a drive connected again, a folder put back) starts
  // again, as it would have: its start was refused while the folder was not there.
  const wasGone = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const before = wasGone.current
    wasGone.current = goneFolders
    if (!state) return
    for (const s of state.sessions) {
      if (!s.draft && !s.archived && before.has(sessionFolder(s)) && !goneFolders.has(sessionFolder(s)) && terminals.refusedForMissingFolder(s.id) && terminals.looksAfter(s.id)) terminals.restart(s)
    }
    // Only when the folders found missing change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goneFolders])
  return { folderGone, setGoneFolders }
}
