// What a session's folder has checked out now, for the pane header. Read when the pane shows,
// when the agent's turn starts or ends (it switches branches during a turn, so the end
// shows the new one) and when the window comes back to the front; nothing runs on a timer.

import { useEffect, useState } from 'react'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'

export function useGitHead(folder: string | undefined, busy: boolean): GitHead | null {
  const [current, setCurrent] = useState<{ folder: string; head: GitHead | null }>()
  useEffect(() => {
    if (!folder) return
    let gone = false
    const read = () => {
      void window.oyakata.gitHead(folder).then(
        (next) => {
          if (!gone) setCurrent((was) => (
            was?.folder === folder && JSON.stringify(was.head) === JSON.stringify(next) ? was : { folder, head: next }
          ))
        },
        () => {},
      )
    }
    // Coming back to the front can say so twice at once (focus, then visibility): the second,
    // right after the first, is dropped.
    let lastBack = 0
    const back = (e: Event) => {
      // Going to the back says nothing new. (Focus says the window is in front by itself.)
      if (e.type === 'visibilitychange' && document.hidden) return
      const now = Date.now()
      const twice = now - lastBack < 200
      lastBack = now
      if (!twice) read()
    }
    read()
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      gone = true
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [folder, busy])
  return current?.folder === folder ? current?.head ?? null : null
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
