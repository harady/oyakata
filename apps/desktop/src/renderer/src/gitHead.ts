// What a session's folder has checked out now, for the pane header. Read when the pane shows,
// when the agent's turn starts or ends (it switches branches during a turn, so the end
// shows the new one) and when the window comes back to the front; nothing runs on a timer.

import { useEffect, useState } from 'react'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'

export function useGitHead(folder: string | undefined, busy: boolean): GitHead | null {
  const [head, setHead] = useState<GitHead | null>(null)
  // A new folder starts over.
  useEffect(() => setHead(null), [folder])
  useEffect(() => {
    if (!folder) return
    let gone = false
    let at = 0
    const read = () => {
      if (document.hidden) return
      // Coming back to the front can say so twice (focus and visibility): one read is enough.
      if (Date.now() - at < 500) return
      at = Date.now()
      void window.oyakata.gitHead(folder).then(
        (next) => {
          if (!gone) setHead((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
        },
        () => {},
      )
    }
    read()
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      gone = true
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [folder, busy])
  return head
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
