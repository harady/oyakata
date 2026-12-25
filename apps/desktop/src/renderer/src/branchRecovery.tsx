import { useEffect, useId, useRef, useState } from 'react'
import { worktreeNameFrom } from '@oyakata/core'
import type { BlockedSwitch, SwitchCommit } from '../../shared/api'
import { FollowedWrite, useFollowedWrite } from './followedWrite'
import { t } from './i18n'

export interface BranchTree {
  folder?: string
  open: (cwd: string) => void
}

/** The main folder is not in the list of linked worktrees. Either can hold the branch. */
export async function existingCheckout(folder: string, name: string): Promise<string | undefined> {
  const list = await window.oyakata.listWorktrees(folder)
  if (!list) return
  return list.worktrees.find((tree) => tree.branch === name)?.path ?? (list.rootBranch === name ? list.root : undefined)
}

async function worktreeRef(folder: string, name: string) {
  const branches = await window.oyakata.checkoutBranches(folder)
  if (branches?.local.includes(name)) return name
  if (!branches?.remote.includes(name)) return
  const points = await window.oyakata.worktreeStartingPoints(folder)
  if (!points) return
  const local = new Set(branches.local)
  const matching = points.branches.filter((ref) => !local.has(ref) && ref.includes('/') && ref.slice(ref.indexOf('/') + 1) === name)
  if (matching.length === 1) return matching[0]
}

export function BranchRecovery({ folder, name, review, tree, detail, busy, onCommit, onClose }: {
  folder: string
  name: string
  review: BlockedSwitch
  tree: BranchTree
  detail?: string
  busy: boolean
  onCommit: (commit: SwitchCommit) => void
  onClose: () => void
}) {
  const { branch, everything } = review
  const [action, setAction] = useState<'commit' | 'tree'>()
  const [message, setMessage] = useState('WIP: ' + branch)
  const [dir, setDir] = useState(worktreeNameFrom(name) ?? '')
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const pending = busy || opening
  // Its hooks can take long, so the commit can be stopped. The switch after it cannot.
  const write = useFollowedWrite(folder, busy)
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (action) dialog.current?.showModal()
  }, [action])

  async function openTree() {
    setOpening(true)
    setError('')
    try {
      const at = await existingCheckout(folder, name)
      if (at) {
        onClose()
        tree.open(at)
        return
      }
      const ref = await worktreeRef(folder, name)
      if (!ref) return setError('The branch or its changes changed. Review the current state and try again.')
      const made = await window.oyakata.createWorktree(folder, { folder: tree.folder, branch: ref, name: dir })
      if (!made.ok) {
        // Someone may have opened it while the dialog was up.
        const there = await existingCheckout(folder, name)
        if (!there) return setError(made.error)
        tree.open(there)
      } else {
        tree.open(made.cwd)
      }
      onClose()
    } catch {
      setError('The Git operation failed.')
    } finally {
      setOpening(false)
    }
  }

  const save = action === 'commit' && everything
  return <>
    <div className="changes-publish-error branch-blocked" role="alert">
      <strong>{t('Could not switch to {name}.', { name })}</strong>
      <p>{t('Switching would overwrite local changes. Your work is still here.')}</p>
      {detail && <details><summary>{t('Git details')}</summary><pre>{detail}</pre></details>}
      {everything && <>
        <button type="button" className="mini" onClick={() => setAction('commit')}>{t('Commit work in progress and switch')}</button>
        <p>{t('Keep the changes on this branch. You can undo the commit when you return.')}</p>
      </>}
      <button type="button" className="mini" onClick={() => { setError(''); setAction('tree') }}>{t('Open in a worktree')}</button>
      <p>{t('Leave your work here and open {name} in another folder.', { name })}</p>
      <button type="button" className="mini" onClick={onClose}>{t('Keep working here')}</button>
    </div>
    {(save || action === 'tree') && <dialog ref={dialog} className="modal changes-publish-dialog branch-choice" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); if (!pending) setAction(undefined) }}>
      <form onSubmit={(e) => e.preventDefault()}>
        <header className="modal-head">
          <h1 id={title}>{save ? t('Commit work in progress and switch to {name}', { name }) : t('Open {name} in a worktree', { name })}</h1>
          <button type="button" className="mini" aria-label={t('Close')} onClick={() => setAction(undefined)} disabled={pending}>×</button>
        </header>
        {save ? <>
          <p>{t('Commit all these files on {branch} without pushing. Files: {count}', { branch, count: String(save.files.length) })}</p>
          {review.partial && <p><strong>{t('Only some of these changes are staged. This stages them all, and they stay staged even if a hook stops the commit.')}</strong></p>}
          <ul className="changes-publish-files">{save.files.map(({ path, oldPath, isNew }) => (
            <li key={path}>{oldPath ? oldPath + ' → ' + path : path}{isNew && <> <span className="changes-tag">{t('New')}</span></>}</li>
          ))}</ul>
          <label>{t('Commit message')}
            <textarea autoFocus rows={3} maxLength={16000} value={message} disabled={pending} onChange={(e) => setMessage(e.currentTarget.value)} />
          </label>
          <FollowedWrite under={write.under} />
        </> : <>
          <p>{t('Leave your work here and open {name} in another folder.', { name })}</p>
          <label>{t('Folder name')}
            <input autoFocus type="text" value={dir} disabled={pending} onChange={(e) => setDir(e.currentTarget.value)} />
          </label>
          {error && <p role="alert" className="changes-publish-error">{t(error)}</p>}
        </>}
        <footer className="changes-publish-actions">
          <button type="button" className="mini" disabled={pending} onClick={() => setAction(undefined)}>{t('Cancel')}</button>
          {save && write.under ? <button key="stop" type="button" className="primary" disabled={write.stopping} onClick={() => void write.stop()}>
            {t(write.stopping ? 'Stopping…' : 'Stop commit')}
          </button> : <button key="go" type="button" className="primary" disabled={pending || (save ? !message.trim() : !dir || worktreeNameFrom(dir) !== dir)}
            onClick={() => {
              if (!save) return void openTree()
              write.starts()
              onCommit({ revision: save.revision, message })
            }}>
            {t(pending ? 'Working…' : save ? 'Commit and switch' : 'Open in a worktree')}
          </button>}
        </footer>
      </form>
    </dialog>}
  </>
}
