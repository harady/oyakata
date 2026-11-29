// What a session's folder has checked out now, for the pane header. Read when the pane shows,
// when the session's status changes (an agent switches branches during its turn, so its end
// shows the new one) and when the window comes back to the front; nothing runs on a timer.

import { useEffect, useState } from 'react'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'

export function useGitHead(folder: string | undefined, status: string): GitHead | null {
  const [head, setHead] = useState<GitHead | null>(null)
  // A new folder starts over.
  useEffect(() => setHead(null), [folder])
  useEffect(() => {
    if (!folder) return
    let gone = false
    const read = () => {
      if (document.hidden) return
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
  }, [folder, status])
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
