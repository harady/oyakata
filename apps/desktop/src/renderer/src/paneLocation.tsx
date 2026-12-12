// Where a pane's agent works, at the lower left: the folder, whether it is the repository's main
// folder or one of its worktrees, and the branch checked out there. It only says; nothing here
// switches. The branch is read when useGitHead reads it, and again when the pane gets the focus.

import { useEffect, useState } from 'react'
import { folderName } from '@oyakata/core'
import type { SessionWorktree } from '@oyakata/core'
import { BranchIcon } from './agentMark'
import { headDetail, headLabel, useGitHead } from './gitHead'
import { t } from './i18n'

export function PaneLocation(props: { folder: string; busy: boolean; focused: boolean }) {
  const { folder, focused } = props
  const { head, readHead } = useGitHead(folder, props.busy)
  useEffect(() => {
    if (focused) void readHead()
  }, [focused, readHead])
  // Undefined until asked, so a worktree is never called local for a moment.
  const [found, setFound] = useState<{ folder: string; tree: SessionWorktree | null }>()
  // Asked beside the branch, not after it, so both show at once.
  useEffect(() => {
    let live = true
    void window.oyakata.worktreeOf(folder).then((tree) => live && setFound({ folder, tree }), () => {})
    return () => {
      live = false
    }
  }, [folder])
  const tree = head && found?.folder === folder ? found.tree : undefined

  return (
    <div className="pane-location">
      <span className="loc-folder" title={folder}>{folderName(tree ? tree.root : folder)}</span>
      {tree !== undefined && (
        <span className="loc-kind" title={tree?.path}>{tree ? `${t('Worktree')} ${folderName(tree.path)}` : t('Local')}</span>
      )}
      {head && (
        <span className="loc-branch" title={headDetail(head)}>
          <BranchIcon size={11} /> {headLabel(head)}
        </span>
      )}
    </div>
  )
}
