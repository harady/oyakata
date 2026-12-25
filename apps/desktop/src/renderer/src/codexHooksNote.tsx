// A line above the message box of a Codex chat while Codex leaves out hooks nobody has reviewed. A
// hook that should have refused a command then does nothing, and with no terminal Codex does not say
// so. **Review hooks** shows each one; it is trusted only when the person presses for it, and Codex
// itself keeps that, as from its own `/hooks`. Closed, the line stays away until a hook is new or
// changed.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { ClaudeStreamEvent, CodexHookToReview } from '@oyakata/core'
import { shownText } from '../../shared/shownText'
import { t } from './i18n'
import { loadJson, saveJson } from './storage'

const READ_KEY = 'oyakata-codex-hooks-read'
type Hooks = Pick<Extract<ClaudeStreamEvent, { kind: 'codex-hooks' }>, 'waiting' | 'reviewed'>
const NONE: Hooks = { waiting: [], reviewed: [] }
const known = new Map<string, Hooks>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Heard from the window's start: a chat may begin before one is shown. */
export function noteCodexHooks(sessionId: string, { waiting, reviewed }: Hooks): void {
  if (waiting.length || reviewed.length) known.set(sessionId, { waiting, reviewed })
  else if (!known.delete(sessionId)) return
  listeners.forEach((listener) => listener())
}

const readBefore = (): string[] => {
  const kept = loadJson(READ_KEY)
  return Array.isArray(kept) ? kept.filter((one): one is string => typeof one === 'string') : []
}

export function CodexHooksNote({ sessionId }: { sessionId: string }) {
  const { waiting, reviewed } = useSyncExternalStore(subscribe, () => known.get(sessionId) ?? NONE)
  const [read, setRead] = useState(readBefore)
  const [closed, setClosed] = useState<readonly string[]>([])
  const [reviewing, setReviewing] = useState(false)
  const asks = waiting.some((hook) => !read.includes(hook.id))
  if (reviewing && waiting.length) return <ReviewHooks sessionId={sessionId} hooks={waiting} onClose={() => setReviewing(false)} />
  if (!asks && reviewed.every((hook) => closed.includes(hook))) return null
  const close = () => {
    if (!asks) return setClosed(reviewed)
    const next = [...new Set([...readBefore(), ...waiting.map((hook) => hook.id)])].slice(-300)
    saveJson(READ_KEY, next)
    setRead(next)
  }
  return (
    <div className={`composer-note codex-hooks-note${asks ? ' ask' : ''}`} role="status">
      <span>
        {!asks
          ? t('The hooks you trusted run in new chats, not in this one.')
          : waiting.length === 1
            ? t('1 Codex hook does not run until you review it.')
            : t('{n} Codex hooks do not run until you review them.', { n: waiting.length })}
      </span>
      <span className="codex-hooks-acts">
        {asks && <button type="button" className="mini" onClick={() => setReviewing(true)}>{t('Review hooks')}</button>}
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close}>×</button>
      </span>
    </div>
  )
}

function ReviewHooks({ sessionId, hooks, onClose }: { sessionId: string; hooks: readonly CodexHookToReview[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => { dialog.current?.showModal() }, [])
  const trust = async (these: readonly CodexHookToReview[]) => {
    setBusy(true)
    setError(await window.oyakata.trustCodexHooks(sessionId, these.map((hook) => hook.id)).catch(() => 'Codex could not save it. Start Codex in a terminal and type /hooks to review them there.'))
    setBusy(false)
  }
  return (
    <dialog ref={dialog} className="modal codex-hooks-review" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="modal-head">
        <h1 id={title}>{t('Review hooks')}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={onClose}>×</button>
      </header>
      <p>{t('Codex runs a hook only once you trust it. It then runs by itself, outside the sandbox, in every session it is set for.')}</p>
      <ul>
        {hooks.map((hook) => (
          <li key={hook.id}>
            <div className="codex-hook-head">
              <strong>{shownText([hook.event, hook.matcher].filter(Boolean).join(' · '))}</strong>
              {hook.changed && <span>{t('Changed since you trusted it')}</span>}
              <button type="button" className="mini" disabled={busy} onClick={() => void trust([hook])}>{t('Trust')}</button>
            </div>
            <pre className="setup-ask-command">{shownText(hook.runs)}</pre>
            {hook.file && <small>{shownText(hook.file)}</small>}
          </li>
        ))}
      </ul>
      {error && <p role="alert">{t(error)}</p>}
      {hooks.length > 1 && <footer className="worktree-cleanup-actions"><button type="button" className="mini" disabled={busy} onClick={() => void trust(hooks)}>{t('Trust all')}</button></footer>}
    </dialog>
  )
}
