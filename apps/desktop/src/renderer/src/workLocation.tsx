import { useEffect, useRef, useState } from 'react'
import { mainFoldersThere, parsePlace, usesClaudeStream, botSessionTest, folderName, isHere, isScratchFolder, projectFolder, projectKey, recentFoldersHere, worktreeLabel, type Bot, type Session } from '@oyakata/core'
import type { GoesOn, WorkLocationPlan, WorkLocationResult, WorktreeList } from '../../shared/api'
import { keepWhileMoving, releaseHeld } from './heldMessages'
import { t } from './i18n'
import { worktreeProblem } from './ownWords'
import { machineOf, MoveSendsList, moveProblem, placeName } from './moveSends'
import { statusOf } from './terminalStatus'

/** Chosen in the list to pick a folder that is not in it. */
const OTHER_FOLDER = '?'

/** Whether a chat is on another machine it was moved to, and so can come back: one begun there stays there. */
const cameFromHere = (session: Session): boolean => !isHere(session.cwd) && usesClaudeStream(session) && !!(session.movedFrom || session.carried)

/** The projects a chat can move to: those of the sessions here, but its own and the bots' folders. For one that can come back from another machine, the one it left first. Null when it can go to no other: it began on another machine, or is a bot's. */
export function projectsToMoveTo(session: Session, sessions: readonly Session[], bots: readonly Bot[], platform: string): string[] | null {
  const isBots = botSessionTest(bots, platform)
  if (isBots(session)) return null
  const here = () => recentFoldersHere(sessions.filter((s) => !isBots(s) && !isScratchFolder(s.cwd)), Infinity)
  if (cameFromHere(session)) {
    const left = session.movedFrom && (session.movedFrom.worktree?.root ?? session.movedFrom.cwd)
    return left ? [left, ...here().filter((f) => projectKey(f, platform) !== projectKey(left, platform))] : here()
  }
  if (!isHere(session.cwd)) return null
  const own = new Set([session.cwd, projectFolder(session), ...(session.worktree ? [session.worktree.root] : [])].map((f) => projectKey(f, platform)))
  return here().filter((f) => !own.has(projectKey(f, platform)))
}

/** The projects on other machines a chat can go on in: those a session here is in. Only Claude Code goes on from a file of its conversation. */
export function machinesToMoveTo(session: Session, sessions: readonly Session[], bots: readonly Bot[], platform: string): string[] {
  return isHere(session.cwd) && usesClaudeStream(session) && !botSessionTest(bots, platform)(session) ? mainFoldersThere(sessions) : []
}

/** `projects`: see projectsToMoveTo; `there`: see machinesToMoveTo; `sentTo`: the machines a conversation was sent to before, and `onSent`: one more; `onTrust`: the person trusts that folder. `onRestart`: the session's agent was stopped for the move, and starts again in this folder (`goesOn`: from this). */
export function WorkLocationDialog({ session, projects, there, sentTo, onSent, onTrust, onRestart, onClose }: { session: Session; projects: readonly string[] | null; there: readonly string[]; sentTo: readonly string[]; onSent: (machine: string) => void; onTrust: (folder: string) => void; onRestart: (cwd: string, goesOn?: GoesOn) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const back = cameFromHere(session)
  const [destinations, setDestinations] = useState<WorktreeList['worktrees'] | null>(null)
  // The project it left is where it comes back to, unless another is chosen.
  const [target, setTarget] = useState(back && session.movedFrom ? projects?.[0] ?? '' : '')
  const [plan, setPlan] = useState<WorkLocationPlan | null>(null)
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [asking, setAsking] = useState(false)
  const [refresh, setRefresh] = useState(0)
  /** Come back: where it is now, the folder that stays on the other machine, and the one here it once left. */
  const [returned, setReturned] = useState<{ cwd: string; stays: string; left?: string } | null>(null)
  const others = [...(projects ?? []), ...there, ...picked]
  /** The other machine of a move between two. */
  const machine = parsePlace(back ? session.cwd : target)?.machine
  const unverified = others.includes(target) ? 'This folder could not be checked.' : 'The worktree could not be verified.'
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    // The worktrees on another machine are not offered.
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
    if (plan.sends && !plan.sends.back) onSent(plan.sends.machine)
    setMoving(true)
    const moved = keepWhileMoving(session.id)
    const result = await window.oyakata.changeWorkLocation(session.id, target, plan.revision, trusted).catch((): WorkLocationResult => ({ ok: false, error: 'The move could not be completed.' }))
    const restarted = result.restart ? (result.ok ? onRestart(result.cwd, result.goesOn) : onRestart(session.cwd)) : Promise.resolve()
    void restarted.catch(() => {}).then(() => {
      moved()
      releaseHeld(session.id, statusOf(session.id))
    })
    if (result.ok && !result.stays) return onClose()
    setMoving(false)
    if (result.ok) return setReturned({ cwd: result.cwd, stays: result.stays!, left: result.left })
    setError(result.left ? `${worktreeProblem(result.error, t)} ${result.left}` : result.error)
    setRefresh((n) => n + 1)
    setPlan(null)
  }

  if (returned) {
    return (
      <dialog ref={dialog} className="modal work-location" aria-labelledby="work-location-title" onCancel={(e) => { e.preventDefault(); onClose() }}>
        <header className="modal-head"><h1 id="work-location-title">{t('The chat is back on this computer')}</h1></header>
        <dl>
          <div><dt>{t('Current location')}</dt><dd>{returned.cwd}</dd></div>
          <div><dt>{t('Still on {machine}, as it was', { machine: machineOf(returned.stays)?.name ?? '' })}</dt><dd>{returned.stays}</dd></div>
          {returned.left && <div><dt>{t('The folder it was in before the move is still on this computer, as it was')}</dt><dd>{returned.left}</dd></div>}
        </dl>
        <footer><button className="primary" autoFocus onClick={onClose}>{t('Close')}</button></footer>
      </dialog>
    )
  }

  return (
    <dialog ref={dialog} className="modal work-location" aria-labelledby="work-location-title" onCancel={(e) => { e.preventDefault(); if (!moving) onClose() }}>
      <header className="modal-head"><h1 id="work-location-title">{t('Change working location')}</h1></header>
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
            {there.length > 0 && (
              <optgroup label={t('A new worktree on another machine')}>
                {there.map((folder) => <option key={folder} value={folder}>{placeName(folder)}</option>)}
              </optgroup>
            )}
            {others.length > there.length && (
              <optgroup label={t(back ? 'A new worktree on this computer' : 'Other projects')}>
                {others.filter((folder) => isHere(folder)).map((folder) => <option key={folder} value={folder}>{folderName(folder)} · {folder}</option>)}
              </optgroup>
            )}
            {projects && <option value={OTHER_FOLDER}>{t('Other folder…')}</option>}
          </select>
        </label>
      )}
      {plan && !(plan.blocked && machine) && (
        <dl>
          {[{ label: 'Current location', where: plan.from }, { label: 'Destination', where: plan.to }].map(({ label, where }) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>{machine && where === plan.to ? t('A new worktree in {folder}', { folder: placeName(where.cwd) }) : where.cwd}</dd>
              {where.commit && <dd>{where.branch ?? (machine && where === plan.to ? t('A new branch') : where.commit.slice(0, 12))} · {t(where.dirty ? 'Has uncommitted changes' : 'Clean')}</dd>}
            </div>
          ))}
        </dl>
      )}
      {plan?.blocked && <p>{plan.blocked === 'changes' ? t('Save or remove the uncommitted changes in both locations before moving.') : plan.blocked === 'different-commit' ? t('Both locations must be on the same commit.') : moveProblem(plan.blocked, back)}</p>}
      {plan?.sends && machine && <MoveSendsList sends={plan.sends} machine={machine.name} first={!sentTo.includes(plan.sends.machine)} />}
      {plan && !plan.blocked && !plan.sends && <p>{t('The same conversation continues in the destination shown above.')}</p>}
      {plan?.elsewhere && <p>{t('Files stay where they are, and so do changes not committed. The permission mode stays the same.')}</p>}
      {target && !plan && !error && <p role="status">{machine ? t('Checking {machine}…', { machine: machine.name }) : t('Checking both locations…')}</p>}
      {error && <p role="alert">{worktreeProblem(error, t)}</p>}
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
          <button className="primary" disabled={!plan || !!plan.blocked || moving} onClick={() => void move()}>{t(moving ? 'Moving…' : plan?.sends ? (back ? 'Fetch and move' : 'Send and move') : 'Move conversation')}</button>
        </footer>
      )}
    </dialog>
  )
}
