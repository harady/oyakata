// The line above the message box of a Codex chat that reads only because Codex's sandbox is not set up
// on this Windows computer (see main/codexSandbox.ts). **Set up** has Codex do it; what that adds to the
// computer is said before it is pressed. Only the app on that computer shows it: Windows asks there.
//
// Closed, the offer stays away from every chat until **Workspace** is chosen by hand. Closing the line
// that waits only closes that one: how the set-up ended is still said.
import { useState, useSyncExternalStore } from 'react'
import type { CodexSandboxNeed } from '../../shared/api'
import { t } from './i18n'
import { loadJson, saveJson } from './storage'

const CLOSED_KEY = 'oyakata-codex-sandbox-closed'
type Needs = Readonly<Record<string, CodexSandboxNeed>>
let needs: Needs = {}
let closed: boolean | undefined
/** The number of the set-up whose waiting line was closed. */
let waitsUnseen = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const tell = () => listeners.forEach((listener) => listener())

export function noteCodexSandbox(now: Needs): void {
  needs = now
  tell()
}

/** Offers the set-up again where it is still needed. */
export function offerCodexSandbox(): void {
  setClosed(false)
}

const isClosed = () => (closed ??= loadJson(CLOSED_KEY) === true)
function setClosed(on: boolean): void {
  if (isClosed() === on) return
  closed = on
  saveJson(CLOSED_KEY, on)
  tell()
}

/** Whether the chat reads only for want of the sandbox, the line above its message box closed or not. */
export function useCodexSandboxWaits(sessionId: string): boolean {
  const need = useSyncExternalStore(subscribe, () => needs[sessionId])
  return !!need && need.phase !== 'done'
}

export function CodexSandboxNote({ sessionId }: { sessionId: string }) {
  const need = useSyncExternalStore(subscribe, () => needs[sessionId])
  const offerClosed = useSyncExternalStore(subscribe, isClosed)
  const unseen = useSyncExternalStore(subscribe, () => waitsUnseen)
  // Pressed, and not told yet that it began.
  const [pressed, setPressed] = useState(-1)
  if (!need || need.phase === 'done') return null
  const { phase, serial } = need
  const busy = pressed === serial && phase !== 'working'
  const setUp = (mode: 'elevated' | 'unelevated') => {
    setPressed(serial)
    window.oyakata.setUpCodexSandbox(sessionId, mode)
  }
  const line = (words: string, more: string | null, onClose: () => void, acts?: React.ReactNode) => (
    <div className={`composer-note codex-sandbox-note${phase === 'failed' ? ' ask' : ''}`} role={phase === 'failed' ? 'alert' : 'status'}>
      <span>
        <span>{words}</span>
        {more && <small>{more}</small>}
      </span>
      <span className="codex-hooks-acts">
        {acts}
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={onClose}>×</button>
      </span>
    </div>
  )
  if (phase === 'working') {
    if (unseen === serial) return null
    const closeThis = () => {
      waitsUnseen = serial
      tell()
    }
    return line(t('Setting up the sandbox…'), need.mode === 'elevated' ? t('Approve it when Windows asks. This may take a few minutes.') : null, closeThis)
  }
  if (offerClosed) return null
  const close = () => setClosed(true)
  if (phase === 'failed') {
    return line(
      t('Could not set up the sandbox.'),
      need.onlyAdmin ? null : t('You can use one without administrator approval, but it carries greater risk if prompt injected.'),
      close,
      <>
        <button type="button" className="mini" disabled={busy} onClick={() => setUp('elevated')}>{t('Try again')}</button>
        {!need.onlyAdmin && <button type="button" className="mini" disabled={busy} onClick={() => setUp('unelevated')}>{t('Use without administrator')}</button>}
      </>,
    )
  }
  return line(
    t('Codex asks before every file it writes until its sandbox is set up.'),
    t('Codex adds Windows users, a group and firewall rules of its own to this computer. It needs administrator approval and applies to Codex in every folder.'),
    close,
    <button type="button" className="mini" disabled={busy} onClick={() => setUp('elevated')}>{t('Set up')}</button>,
  )
}
