// What a session's folder has checked out now, for the pane header. Read when the pane shows,
// when the agent's turn starts or ends (it switches branches during a turn, so the end
// shows the new one) and when the window comes back to the front; nothing runs on a timer.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'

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
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      latestRead.current++
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [folder, readHead])
  const head = current?.folder === folder ? current?.head ?? null : null
  return { head, readHead }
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
