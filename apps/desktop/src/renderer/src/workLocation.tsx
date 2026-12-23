import { useEffect, useRef, useState } from 'react'
import { botSessionTest, folderName, isHere, isScratchFolder, projectFolder, projectKey, recentFoldersHere, worktreeLabel, type Bot, type Session } from '@oyakata/core'
import type { WorkLocationPlan, WorkLocationResult, WorktreeList } from '../../shared/api'
import { keepWhileMoving, releaseHeld } from './heldMessages'
import { t } from './i18n'
import { statusOf } from './terminalStatus'

/** Chosen in the list to pick a folder that is not in it. */
const OTHER_FOLDER = '?'

/** The projects a chat can move to: those of the sessions here, but its own and the bots' folders. Null when it can go to no other: it is on another machine, or a bot's. */
export function projectsToMoveTo(session: Session, sessions: readonly Session[], bots: readonly Bot[], platform: string): string[] | null {
  const isBots = botSessionTest(bots, platform)
  if (!isHere(session.cwd) || isBots(session)) return null
  const own = new Set([session.cwd, projectFolder(session), ...(session.worktree ? [session.worktree.root] : [])].map((f) => projectKey(f, platform)))
  return recentFoldersHere(sessions.filter((s) => !isBots(s) && !isScratchFolder(s.cwd)), Infinity).filter((f) => !own.has(projectKey(f, platform)))
}

/** `projects`: see projectsToMoveTo; `onTrust`: the person trusts that folder. `onRestart`: the session's agent was stopped for the move, and starts again in this folder. */
export function WorkLocationDialog({ session, projects, onTrust, onRestart, onClose }: { session: Session; projects: readonly string[] | null; onTrust: (folder: string) => void; onRestart: (cwd: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [destinations, setDestinations] = useState<WorktreeList['worktrees'] | null>(null)
  const [target, setTarget] = useState('')
  const [plan, setPlan] = useState<WorkLocationPlan | null>(null)
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [asking, setAsking] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const others = [...(projects ?? []), ...picked]
  const unverified = others.includes(target) ? 'This folder could not be checked.' : 'The worktree could not be verified.'
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    // A session on another machine stays where it is.
    if (!isHere(session.cwd)) return setDestinations([])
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
        if (!choice) setError(unverified)
      },
      () => { if (live) setError(unverified) },
    )
    return () => { live = false }
  }, [session.id, target, refresh])

  const choose = async (value: string) => {
    if (value !== OTHER_FOLDER) return go(value)
    const folder = await window.oyakata.pickFolder().catch(() => null)
    if (!folder) return
    if (!others.includes(folder) && !destinations?.some((tree) => tree.path === folder)) setPicked((now) => [...now, folder])
    go(folder)
  }
  const go = (value: string) => {
    setTarget(value)
    // Looked at anew, also when it is the one chosen already.
    setRefresh((n) => n + 1)
    setPlan(null)
    setError('')
    setAsking(false)
  }

  const move = async (trusted?: string) => {
    if (!plan || plan.blocked || moving) return
    if (plan.trust && plan.trust !== trusted) return setAsking(true)
    setAsking(false)
    if (trusted) onTrust(trusted)
    setMoving(true)
    const moved = keepWhileMoving(session.id)
    const result = await window.oyakata.changeWorkLocation(session.id, target, plan.revision, trusted).catch((): WorkLocationResult => ({ ok: false, error: 'The move could not be completed.' }))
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
      ) : destinations.length === 0 && !projects ? (
        <p>{t('No existing worktree is available for this conversation.')}</p>
      ) : (
        <label>
          {t('Destination')}
          <select value={target} disabled={moving} onChange={(e) => void choose(e.target.value)}>
            <option value="" disabled>{t(projects ? 'Choose a destination' : 'Choose a worktree')}</option>
            {destinations.map((tree) => <option key={tree.path} value={tree.path}>{session.worktree ? t('Local') : [worktreeLabel(tree), tree.branch].filter(Boolean).join(' · ')}</option>)}
            {others.length > 0 && (
              <optgroup label={t('Other projects')}>
                {others.map((folder) => <option key={folder} value={folder}>{folderName(folder)} · {folder}</option>)}
              </optgroup>
            )}
            {projects && <option value={OTHER_FOLDER}>{t('Other folder…')}</option>}
          </select>
        </label>
      )}
      {plan && (
        <dl>
          {[{ label: 'Current location', where: plan.from }, { label: 'Destination', where: plan.to }].map(({ label, where }) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>{where.cwd}</dd>
              {where.commit && <dd>{where.branch ?? where.commit.slice(0, 12)} · {t(where.dirty ? 'Has uncommitted changes' : 'Clean')}</dd>}
            </div>
          ))}
        </dl>
      )}
      {plan?.blocked && <p>{t(plan.blocked === 'changes' ? 'Save or remove the uncommitted changes in both locations before moving.' : 'Both locations must be on the same commit.')}</p>}
      {plan && !plan.blocked && <p>{t('The same conversation continues in the destination shown above.')}</p>}
      {plan?.elsewhere && <p>{t('Files stay where they are, and so do changes not committed. The permission mode stays the same.')}</p>}
      {target && !plan && !error && <p role="status">{t('Checking both locations…')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {asking && plan?.trust ? (
        <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
          <strong>{t('Do you trust the files in this folder?')}</strong>
          <code className="folder-trust-path">{plan.trust}</code>
          <span>{t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')}</span>
          <span className="folder-trust-answers">
            <button type="button" autoFocus onClick={() => setAsking(false)}>{t('Cancel')}</button>
            <button type="button" className="primary" onClick={() => void move(plan.trust)}>{t('Trust and move')}</button>
          </span>
        </div>
      ) : (
        <footer>
          <button disabled={moving} onClick={onClose}>{t('Cancel')}</button>
          <button className="primary" disabled={!plan || !!plan.blocked || moving} onClick={() => void move()}>{t(moving ? 'Moving…' : 'Move conversation')}</button>
        </footer>
      )}
    </dialog>
  )
}
