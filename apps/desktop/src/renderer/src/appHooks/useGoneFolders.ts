import { useCallback, useEffect, useRef, useState } from 'react'
import { isHere, type AppState, type Session } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { sessionFolder, WORKTREE_LOOK_MS } from '../appHelpers'

/**
 * Of these folders (one on each line), those that are not there. Looked for at the start, whenever
 * the window comes back to the front, when a session ends, and as `also` says.
 */
function useMissing(folderPaths: string, also: (look: () => void) => () => void) {
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const paths = folderPaths ? folderPaths.split('\n') : []
    if (!paths.length) return setMissing((before) => (before.size ? new Set() : before))
    let live = true
    // One look at a time; none while the window is hidden (it looks again when it comes back).
    let looking = false
    // Asked for during a look: what it finds may be from before.
    let again = false
    const look = () => {
      if (looking) again = true
      if (looking || document.hidden) return
      looking = true
      void window.oyakata.missingFolders(paths).catch(() => null).then((gone) => {
        looking = false
        if (!live) return
        if (gone) setMissing((before) => (before.size === gone.length && gone.every((g) => before.has(g)) ? before : new Set(gone)))
        if (again) {
          again = false
          look()
        }
      })
    }
    look()
    const stopAlso = also(look)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    const stop = terminals.onStatus((_id, status) => status === 'exited' && look())
    return () => {
      live = false
      stopAlso()
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
      stop()
    }
  }, [folderPaths, also])
  const back = useCallback((folder: string) => setMissing((before) => (before.has(folder) ? new Set([...before].filter((f) => f !== folder)) : before)), [])
  return [missing, back] as const
}

const everyFewSeconds = (look: () => void) => {
  const timer = setInterval(look, WORKTREE_LOOK_MS)
  return () => clearInterval(timer)
}
/** A machine is asked no more often than it must be: when it is reached, or was cut off. */
const whenReached = (look: () => void) => window.oyakata.onFoldersElsewhere(look)

export function useGoneFolders(state: AppState | null) {
  // Sessions' folders that are not there: a worktree taken away outside the app (`git worktree
  // remove`), a folder moved or renamed, a drive not connected. On another machine only worktrees.
  const paths = (is: (s: Session) => boolean) => (state ? [...new Set(state.sessions.flatMap((s) => (s.draft || s.archived || !is(s) ? [] : [sessionFolder(s)])))].sort().join('\n') : '')
  const [here, backHere] = useMissing(paths((s) => isHere(sessionFolder(s))), everyFewSeconds)
  const [elsewhere, backElsewhere] = useMissing(paths((s) => !!s.worktree && !isHere(sessionFolder(s))), whenReached)
  const folderGone = useCallback((s: Session) => !s.draft && (here.has(sessionFolder(s)) || elsewhere.has(sessionFolder(s))), [here, elsewhere])
  const folderBack = useCallback((folder: string) => (backHere(folder), backElsewhere(folder)), [backHere, backElsewhere])
  // A session whose folder comes back (a drive connected again, a folder put back) starts
  // again, as it would have: its start was refused while the folder was not there.
  const wasGone = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const before = wasGone.current
    const now = new Set([...here, ...elsewhere])
    wasGone.current = now
    if (!state) return
    for (const s of state.sessions) {
      if (!s.draft && !s.archived && before.has(sessionFolder(s)) && !now.has(sessionFolder(s)) && terminals.refusedForMissingFolder(s.id) && terminals.looksAfter(s.id)) terminals.restart(s)
    }
    // Only when the folders found missing change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here, elsewhere])
  return { folderGone, folderBack }
}
