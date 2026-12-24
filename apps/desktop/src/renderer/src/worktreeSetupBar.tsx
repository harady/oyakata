// What the panes of a session say of its new worktree. Its setup command: waited for before the
// agent starts, or failed (the command runs in a terminal beside the session). And that it starts
// from an older copy of its base branch, which could not be fetched, or with submodules left empty;
// or that another repository of its project got none. Also that a session started from an item could
// not be linked to it.

import { useSyncExternalStore } from 'react'
import { seenText } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'
import type { EmptySubmodule, KeptSetup } from '../../shared/api'

export interface SetupRun extends KeptSetup {
  /** The repository's command, shown while asking whether to run it. */
  command?: string
}

let runs: Readonly<Record<string, SetupRun>> = {}
const { subscribe, tell } = createListeners()
/** Where what is said is kept beyond this page (see main/worktreeSetups.ts). */
let keep: (sessionId: string, setup: KeptSetup | null) => void = () => {}
export function setSetupKeeper(to: typeof keep): void {
  keep = to
}

/** Sets what is said of a session's setup; null when there is nothing left to say. */
export function noteSetup(sessionId: string, run: SetupRun | null): void {
  if (!run && !runs[sessionId]) return
  const next = { ...runs }
  if (run) next[sessionId] = run
  else delete next[sessionId]
  runs = next
  keep(sessionId, run)
  tell()
}

export function setupRunOf(sessionId: string): SetupRun | undefined {
  return runs[sessionId]
}

/** The session whose setup a shell runs. */
export function setupSessionOf(shellId: string): string | undefined {
  return Object.keys(runs).find((id) => runs[id]!.shellId === shellId)
}

/** The base branch each session's worktree has an older copy of, until closed. Not saved. */
const olderBases = new Map<string, string>()

export function noteOlderBase(sessionId: string, branch: string | null): void {
  if (branch) olderBases.set(sessionId, branch)
  else if (!olderBases.delete(sessionId)) return
  tell()
}

/** The submodules each session's worktree was left without, until closed. Not saved. */
const emptySubmodules = new Map<string, readonly EmptySubmodule[]>()

export function noteEmptySubmodules(sessionId: string, empty: readonly EmptySubmodule[] | null | undefined): void {
  if (empty?.length) emptySubmodules.set(sessionId, empty)
  else if (!emptySubmodules.delete(sessionId)) return
  tell()
}

/** The repositories that got no worktree with each session's, not trusted yet, until closed. Not saved. */
const untrustedOnes = new Map<string, readonly string[]>()

export function noteUntrusted(sessionId: string, roots: readonly string[] | null): void {
  if (roots) untrustedOnes.set(sessionId, roots)
  else if (!untrustedOnes.delete(sessionId)) return
  tell()
}

/** The item each session was started from and could not be linked to (its number), until closed. Not saved. */
const unlinkedItems = new Map<string, number>()

export function noteUnlinkedItem(sessionId: string, n: number | null): void {
  if (n !== null) unlinkedItems.set(sessionId, n)
  else if (!unlinkedItems.delete(sessionId)) return
  tell()
}

export const untrustedNote = (roots: readonly string[]): string =>
  t('Not trusted yet, so no worktree: {folders}. The agent changes what you added from there where it is. To get one next time, start a chat in that folder and trust it.', { folders: roots.map(seenText).join(', ') })

type Props = { sessionId: string; onAllow: () => void; onRetry: () => void; onStartAnyway: () => void; onDismiss: () => void }

export function WorktreeSetupBar(props: Props) {
  const older = useSyncExternalStore(subscribe, () => olderBases.get(props.sessionId))
  const empty = useSyncExternalStore(subscribe, () => emptySubmodules.get(props.sessionId))
  const untrusted = useSyncExternalStore(subscribe, () => untrustedOnes.get(props.sessionId))
  const unlinked = useSyncExternalStore(subscribe, () => unlinkedItems.get(props.sessionId))
  return (
    <>
      {unlinked !== undefined && (
        <div className="sign-in-bar" role="status">
          <span>{t('This session could not be linked to item #{n}.', { n: unlinked })}</span>
          <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => noteUnlinkedItem(props.sessionId, null)}>
            ×
          </button>
        </div>
      )}
      {older && (
        <div className="sign-in-bar signed-in" role="status">
          <span>{t('Could not fetch {branch}: the worktree starts from the copy fetched earlier.', { branch: older })}</span>
          <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => noteOlderBase(props.sessionId, null)}>
            ×
          </button>
        </div>
      )}
      {empty && (
        <div className="sign-in-bar signed-in" role="status">
          <span title={empty.map((s) => `${s.path}: ${t(s.reason)}`).join('\n')}>
            {t('Submodules left empty in this worktree: {names}. {reason}', { names: empty.map((s) => s.path).join(', '), reason: t(empty[0]!.reason) })}
          </span>
          <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => noteEmptySubmodules(props.sessionId, null)}>
            ×
          </button>
        </div>
      )}
      {untrusted && (
        <div className="sign-in-bar signed-in" role="status">
          <span>{untrustedNote(untrusted)}</span>
          <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => noteUntrusted(props.sessionId, null)}>
            ×
          </button>
        </div>
      )}
      <SetupCommandBar {...props} />
    </>
  )
}

function SetupCommandBar(props: Props) {
  const run = useSyncExternalStore(subscribe, () => setupRunOf(props.sessionId))
  // Beside an agent that runs already, the command's own terminal says how it goes.
  if (!run || run.state === 'looking' || (run.state === 'running' && !run.waiting)) return null
  if (run.state === 'asking') {
    return (
      <div className="sign-in-bar setup-ask" role="group" aria-label={t('Setup command from the repository')}>
        <span>{t('This repository asks to run a setup command in each new worktree:')}</span>
        <pre className="setup-ask-command">{run.command}</pre>
        <button className="primary" onClick={props.onAllow}>{t('Run it')}</button>
        <button className="mini" onClick={props.onStartAnyway}>{t("Don’t run it")}</button>
      </div>
    )
  }
  const ended = run.state === 'failed' || run.state === 'closed'
  return (
    <div className={`sign-in-bar${ended ? '' : ' signed-in'}`} role="status">
      <span>{run.state === 'closed' ? t('Oyakata was closed while the setup command ran.') : ended ? t('The setup command failed.') : t('The agent starts once the setup command has finished.')}</span>
      {ended && (
        <button className="mini" onClick={props.onRetry}>
          {t('Run it again')}
        </button>
      )}
      {run.waiting ? (
        <button className={ended ? 'primary' : 'mini'} onClick={props.onStartAnyway}>
          {t('Start the agent anyway')}
        </button>
      ) : (
        <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={props.onDismiss}>
          ×
        </button>
      )}
    </div>
  )
}
