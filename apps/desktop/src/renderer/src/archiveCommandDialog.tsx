// The gate a worktree passes before it is deleted, when its project has an archive command: a
// command of the repository's own is shown and asked about first, it runs, and one that fails keeps
// the worktree unless the person deletes it anyway. See main/archiveCommand.ts.

import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import type { ArchiveCommandResult } from '../../shared/api'
import { t } from './i18n'

type Failed = Extract<ArchiveCommandResult, { ok: false }>
type Answer = 'run' | 'skip' | 'keep'
interface Shown {
  title: string
  command: string
  /** Asked about, running (with how to stop it), or ended without success. */
  step: { kind: 'ask'; changed: boolean } | { kind: 'running'; stop: () => void } | { kind: 'failed'; end: Failed }
  answer?: (answer: Answer) => void
}

// One at a time: another waits until the one shown has gone.
let shown: readonly Shown[] = []
const listeners = new Set<() => void>()
const change = (next: readonly Shown[]) => {
  shown = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const ask = (what: Omit<Shown, 'answer'>) => new Promise<Answer>((resolve) => {
  const item: Shown = { ...what, answer: (answer) => { change(shown.filter((o) => o !== item)); resolve(answer) } }
  change([...shown, item])
})

/** What was agreed before anything stops: the command to run (none: nothing to run), or not to go on. */
export type ArchiveAgreed = { go: false } | { go: true; command?: string }

/** Asks about the command of a session's worktree when it has to be asked about. */
export async function askArchiveCommand(sessionId: string, title: string, changed = false): Promise<ArchiveAgreed> {
  const found = await window.oyakata.archiveCommand(sessionId)
  if (!found) return { go: true }
  if (!found.ask) return { go: true, command: found.command }
  const answer = await ask({ title, command: found.command, step: { kind: 'ask', changed } })
  return answer === 'keep' ? { go: false } : { go: true, ...(answer === 'run' ? { command: found.command } : {}) }
}

/** Runs the command agreed to; whether the worktree may be deleted now. */
export async function runArchiveCommand(sessionId: string, title: string, agreed: ArchiveAgreed): Promise<boolean> {
  for (let now = agreed; ; ) {
    if (!now.go) return false
    const { command } = now
    if (command === undefined) return true
    const item: Shown = { title, command, step: { kind: 'running', stop: () => void window.oyakata.stopArchiveCommand(sessionId) } }
    change([...shown, item])
    const end = await window.oyakata.runArchiveCommand(sessionId, command)
      .catch((error: unknown): Failed => ({ ok: false, why: 'failed', output: String(error) }))
      .finally(() => change(shown.filter((o) => o !== item)))
    if (end.ok) return true
    if (end.why === 'changed') {
      now = await askArchiveCommand(sessionId, title, true)
      continue
    }
    const answer = await ask({ title, command, step: { kind: 'failed', end } })
    if (answer !== 'run') return answer === 'skip'
  }
}

function failure(end: Failed): string {
  if (end.why === 'timeout') return t('The archive command took too long and was stopped. The worktree was not deleted.')
  if (end.why === 'stopped') return t('The archive command was stopped. The worktree was not deleted.')
  return end.code === undefined ? t('The archive command failed. The worktree was not deleted.')
    : t('The archive command failed (exit code {code}). The worktree was not deleted.', { code: end.code })
}

export function ArchiveCommandDialog() {
  const item = useSyncExternalStore(subscribe, () => shown[0])
  return item ? <Gate key={shownKey(item)} item={item} /> : null
}

// A new dialog for each step, so the focus starts at its own first button.
const keys = new WeakMap<Shown, number>()
let lastKey = 0
function shownKey(item: Shown): number {
  const key = keys.get(item) ?? ++lastKey
  keys.set(item, key)
  return key
}

function Gate({ item }: { item: Shown }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const { step, title, command, answer } = item
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="modal archive-command" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); answer?.('keep') }}>
      <h1 id={heading}>{t(step.kind === 'ask' ? 'Archive command from the repository' : 'Archive command')}</h1>
      <p role={step.kind === 'failed' ? 'alert' : 'status'}>
        {step.kind === 'failed' ? failure(step.end)
          : step.kind === 'running' ? t('Running before the worktree of "{title}" is deleted…', { title })
            : step.changed ? t('The command changed. Before the worktree of "{title}" is deleted, this repository now asks to run:', { title })
              : t('Before the worktree of "{title}" is deleted, this repository asks to run:', { title })}
      </p>
      <pre className="setup-ask-command">{command}</pre>
      {step.kind === 'failed' && step.end.output && <pre className="setup-ask-command archive-output" aria-label={t('Output')} tabIndex={0}>{t(step.end.output)}</pre>}
      <footer className="worktree-cleanup-actions">
        {step.kind === 'running' ? <button type="button" className="mini" onClick={step.stop}>{t('Stop')}</button> : (
          <>
            <button type="button" className="mini" autoFocus onClick={() => answer?.('keep')}>{t(step.kind === 'ask' ? 'Cancel' : 'Keep the worktree')}</button>
            <button type="button" className="mini" onClick={() => answer?.('skip')}>{t(step.kind === 'ask' ? 'Delete without running it' : 'Delete anyway')}</button>
            <button type="button" className="mini" onClick={() => answer?.('run')}>{t(step.kind === 'ask' ? 'Run it' : 'Run it again')}</button>
          </>
        )}
      </footer>
    </dialog>
  )
}
