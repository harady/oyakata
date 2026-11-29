// What a session's folder has checked out now, for the pane header: read when the pane shows,
// again every few seconds while the window is in front (an agent may switch branches), and
// whenever the window comes back to the front.

import { useEffect, useState } from 'react'
import type { GitHead } from '../../shared/api'
import { t } from './i18n'

const EVERY_MS = 10_000

export function useGitHead(folder: string | undefined): GitHead | null {
  const [head, setHead] = useState<GitHead | null>(null)
  useEffect(() => {
    setHead(null)
    if (!folder) return
    let gone = false
    let last = ''
    const read = () => {
      if (document.hidden) return
      void window.oyakata.gitHead(folder).then(
        (next) => {
          const key = JSON.stringify(next)
          if (gone || key === last) return
          last = key
          setHead(next)
        },
        () => {},
      )
    }
    read()
    const timer = setInterval(read, EVERY_MS)
    window.addEventListener('focus', read)
    return () => {
      gone = true
      clearInterval(timer)
      window.removeEventListener('focus', read)
    }
  }, [folder])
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
