import { useEffect, useRef, useState } from 'react'
import { worktreeLabel, type Session } from '@oyakata/core'
import type { WorkLocationPlan, WorkLocationResult, WorktreeList } from '../../shared/api'
import { keepWhileMoving, releaseHeld } from './heldMessages'
import { t } from './i18n'
import { statusOf } from './terminalStatus'

/** `onRestart`: the session's agent was stopped for the move, and starts again in this folder. */
export function WorkLocationDialog({ session, onRestart, onClose }: { session: Session; onRestart: (cwd: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [destinations, setDestinations] = useState<WorktreeList['worktrees'] | null>(null)
  const [target, setTarget] = useState('')
  const [plan, setPlan] = useState<WorkLocationPlan | null>(null)
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    void Promise.all([window.oyakata.listWorktrees(session.cwd), window.oyakata.worktreeOf(session.cwd)]).then(
      ([list, tree]) => {
        if (!live) return
        const choices = list ? tree ? [{ path: list.root, branch: '' }] : list.worktrees : []
        setDestinations(choices)
        if (choices.length === 1) setTarget(choices[0]!.path)
      },
      () => { if (live) setDestinations([]) },
    )
    return () => { live = false }
  }, [session.cwd])
  useEffect(() => {
    if (!target) return
    let live = true
    void window.oyakata.workLocationPlan(session.id, target).then(
      (choice) => {
        if (!live) return
        setPlan(choice)
        if (!choice) setError('The worktree could not be verified.')
      },
      () => { if (live) setError('The worktree could not be verified.') },
    )
    return () => { live = false }
  }, [session.id, target, refresh])

  const move = async () => {
    if (!plan || plan.blocked || moving) return
    setMoving(true)
    const moved = keepWhileMoving(session.id)
    const result = await window.oyakata.changeWorkLocation(session.id, target, plan.revision).catch((): WorkLocationResult => ({ ok: false, error: 'The move could not be completed.' }))
    const restarted = result.restart ? onRestart(result.ok ? plan.to.cwd : session.cwd) : Promise.resolve()
    void restarted.catch(() => {}).then(() => {
      moved()
      releaseHeld(session.id, statusOf(session.id))
    })
    if (result.ok) {
      onClose()
      return
    }
    setMoving(false)
    setError(result.error)
    setRefresh((n) => n + 1)
    setPlan(null)
  }

  return (
    <dialog ref={dialog} className="modal work-location" aria-labelledby="work-location-title" onCancel={(e) => { e.preventDefault(); if (!moving) onClose() }}>
      <header className="modal-head"><h2 id="work-location-title">{t('Change working location')}</h2></header>
      {destinations === null ? (
        <p>{t('Looking for worktrees…')}</p>
      ) : destinations.length === 0 ? (
        <p>{t('No existing worktree is available for this conversation.')}</p>
      ) : (
        <label>
          {t('Destination')}
          <select value={target} disabled={moving} onChange={(e) => { setTarget(e.target.value); setPlan(null); setError('') }}>
            <option value="" disabled>{t('Choose a worktree')}</option>
            {destinations.map((tree) => <option key={tree.path} value={tree.path}>{session.worktree ? t('Local') : [worktreeLabel(tree), tree.branch].filter(Boolean).join(' · ')}</option>)}
          </select>
        </label>
      )}
      {plan && (
        <dl>
          {[{ label: 'Current location', where: plan.from }, { label: 'Destination', where: plan.to }].map(({ label, where }) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>{where.cwd}</dd>
              <dd>{where.branch ?? where.commit.slice(0, 12)} · {t(where.dirty ? 'Has uncommitted changes' : 'Clean')}</dd>
            </div>
          ))}
        </dl>
      )}
      {plan?.blocked && <p>{t(plan.blocked === 'changes' ? 'Save or remove the uncommitted changes in both locations before moving.' : 'Both locations must be on the same commit.')}</p>}
      {plan && !plan.blocked && <p>{t('The same conversation continues in the destination shown above.')}</p>}
      {target && !plan && !error && <p role="status">{t('Checking both locations…')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <footer>
        <button disabled={moving} onClick={onClose}>{t('Cancel')}</button>
        <button className="primary" disabled={!plan || !!plan.blocked || moving} onClick={() => void move()}>{t(moving ? 'Moving…' : 'Move conversation')}</button>
      </footer>
    </dialog>
  )
}
