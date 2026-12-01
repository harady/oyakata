// A new worktree's setup command, as the panes of its session say it: waited for before the
// agent starts, or failed. The command runs in a terminal beside the session.

import { useSyncExternalStore } from 'react'
import { t } from './i18n'

export interface SetupRun {
  state: 'running' | 'failed'
  /** The shell session running the command. */
  shellId: string
  /** The session's agent waits for it. */
  waiting: boolean
}

let runs: Readonly<Record<string, SetupRun>> = {}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Sets what is said of a session's setup; null when there is nothing left to say. */
export function noteSetup(sessionId: string, run: SetupRun | null): void {
  if (!run && !runs[sessionId]) return
  const next = { ...runs }
  if (run) next[sessionId] = run
  else delete next[sessionId]
  runs = next
  for (const listener of listeners) listener()
}

export function setupRunOf(sessionId: string): SetupRun | undefined {
  return runs[sessionId]
}

/** The session whose setup a shell runs. */
export function setupSessionOf(shellId: string): string | undefined {
  return Object.keys(runs).find((id) => runs[id]!.shellId === shellId)
}

export function WorktreeSetupBar(props: { sessionId: string; onRetry: () => void; onStartAnyway: () => void; onDismiss: () => void }) {
  const run = useSyncExternalStore(subscribe, () => setupRunOf(props.sessionId))
  // Beside an agent that runs already, the command's own terminal says how it goes.
  if (!run || (run.state === 'running' && !run.waiting)) return null
  return (
    <div className={`sign-in-bar${run.state === 'failed' ? '' : ' signed-in'}`} role="status">
      <span>{run.state === 'failed' ? t('The setup command failed.') : t('The agent starts once the setup command has finished.')}</span>
      {run.state === 'failed' && (
        <button className="mini" onClick={props.onRetry}>
          {t('Run it again')}
        </button>
      )}
      {run.waiting ? (
        <button className={run.state === 'failed' ? 'primary' : 'mini'} onClick={props.onStartAnyway}>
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
