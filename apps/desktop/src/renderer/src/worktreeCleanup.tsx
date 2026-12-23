import { useEffect, useId, useRef, useState } from 'react'
import { ARCHIVED_WORKTREE_DAYS, CLEANUP_DAY_CHOICES } from '@oyakata/core'
import type { ArchivedWorktreeCandidate, KeptArchivedWorktree, WorktreeCleanupRecord } from '../../shared/api'
import { askArchiveCommand, runArchiveCommand } from './archiveCommandDialog'
import { t } from './i18n'

const KEPT_REASON = {
  changes: 'Has changes not committed',
  unpushed: 'Has commits not pushed to a remote',
  moved: 'Is no longer on its own branch',
  other: 'Could not be checked safely',
} as const

export function WorktreeCleanup({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [request, setRequest] = useState(0)
  // How long archived a worktree is to be listed: chosen here, not kept (it starts at the usual 30 days).
  const [days, setDays] = useState(ARCHIVED_WORKTREE_DAYS)
  const [result, setResult] = useState<{ request: number; candidates: ArchivedWorktreeCandidate[] | null; kept: KeptArchivedWorktree[]; records: WorktreeCleanupRecord[] }>()
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const [removing, setRemoving] = useState(false)
  const [reported, setReported] = useState<{ removed: number; kept: number }>()
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    void window.oyakata.archivedWorktreeReport(days).then(
      ({ ready, kept, records }) => { if (live) setResult({ request, candidates: ready, kept, records }) },
      () => { if (live) setResult({ request, candidates: null, kept: [], records: [] }) },
    )
    return () => { live = false }
  }, [request, days])
  const waiting = result?.request !== request
  const candidates = result?.candidates
  const kept = result?.kept ?? []
  const records = result?.records ?? []
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const cleanup = async () => {
    if (removing || waiting) return
    const selected = candidates?.filter((item) => selectedIds.includes(item.id))
    if (!selected?.length || !confirm(selected.some((item) => item.dropsBranch)
      ? t('Remove {count} selected worktrees? Branches whose pull request was merged ({branches}) are deleted too. Conversations are kept.', { count: selected.length, branches: selected.filter((item) => item.dropsBranch).map((item) => item.branch).join(', ') })
      : t('Remove {count} selected worktrees? Their branches and conversations are kept.', { count: selected.length }))) return
    setRemoving(true)
    const removedIds = new Set<string>()
    for (const item of selected) {
      const name = item.title || item.branch
      const ready = await askArchiveCommand(item.id, name).then((agreed) => runArchiveCommand(item.id, name, agreed)).catch(() => false)
      if (ready && await window.oyakata.cleanArchivedWorktree(item.id, item.head, days).catch(() => false)) removedIds.add(item.id)
    }
    setSelectedIds([])
    setRemoving(false)
    setReported({ removed: removedIds.size, kept: selected.length - removedIds.size })
    setRequest((n) => n + 1)
  }
  return (
    <dialog ref={dialog} className="modal worktree-cleanup" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); if (!removing) close() }}>
      <header className="modal-head">
        <h1 id={title}>{t('Clean up archived worktrees')}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close} disabled={removing} autoFocus>×</button>
      </header>
      <p className="hint">{t('Only clean worktrees archived for at least {days} days with commits known to a remote are listed. Their branches are kept unless their pull request was merged. Conversations are kept.', { days })}</p>
      <label className="worktree-cleanup-age">{t('Archived for at least')}
        <select value={days} disabled={removing} onChange={(event) => { setSelectedIds([]); setReported(undefined); setDays(Number(event.currentTarget.value)) }}>
          {CLEANUP_DAY_CHOICES.map((n) => <option key={n} value={n}>{t('{days} days', { days: n })}</option>)}
        </select>
      </label>
      {waiting ? <p className="hint" role="status">{t('Checking archived worktrees…')}</p> :
        !candidates ? <p className="hint" role="status">{t('Could not check archived worktrees.')}</p> :
          candidates.length ? (
            <ul className="worktree-cleanup-list">
              {candidates.map((item) => (
                <li key={item.id}>
                  <label>
                    <input type="checkbox" checked={selectedIds.includes(item.id)} disabled={removing}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked
                        setSelectedIds((before) => checked ? [...before, item.id] : before.filter((id) => id !== item.id))
                      }} />
                    <span>
                      <strong>{item.title || item.branch}</strong>
                      <small title={item.path}>{item.branch} · {item.path}</small>
                      {item.dropsBranch && <small>{t('Its pull request was merged: the branch is deleted too.')}</small>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : <p className="hint" role="status">{t('No archived worktrees are ready to clean up.')}</p>}
      {kept.length > 0 && (
        <details className="worktree-cleanup-kept">
          <summary>{t('Kept: {count}', { count: kept.length })}</summary>
          <ul className="worktree-cleanup-list">
            {kept.map((item) => (
              <li key={item.id}>
                <span>
                  <strong>{item.title || item.branch}</strong>
                  <small title={item.path}>{t(KEPT_REASON[item.reason])} · {item.branch}</small>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {records.length > 0 && (
        <details className="worktree-cleanup-kept">
          <summary>{t('Recent cleanups')}</summary>
          <ul className="worktree-cleanup-list">
            {records.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                <span>
                  <strong>{item.title || item.branch}</strong>
                  <small>{new Date(item.at).toLocaleString()} · {t(item.removed ? 'Removed' : 'Kept')} · {item.branch}{item.branchDeleted ? ` · ${t('Branch deleted')}` : ''}</small>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {reported && <p role="status">{t('Removed: {removed}. Kept: {kept}.', reported)}</p>}
      <footer className="worktree-cleanup-actions">
        <button type="button" className="mini" disabled={waiting || removing} onClick={() => {
          setSelectedIds([])
          setRequest((n) => n + 1)
        }}>{t('Refresh')}</button>
        <button type="button" className="mini" disabled={waiting || removing || !selectedIds.length}
          onClick={() => void cleanup()}>{t(removing ? 'Removing worktrees…' : 'Remove selected worktrees')}</button>
      </footer>
    </dialog>
  )
}
