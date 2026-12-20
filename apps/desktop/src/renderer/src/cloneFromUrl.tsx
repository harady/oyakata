// "Clone from URL…" in the New session page's folder list: asks for a Git address and the folder to
// put it in, shows how far git is, and gives the new folder back as the one chosen. Git is run by the
// main process (see main/gitClone.ts); nothing is asked of the person but the address and the place.
// A password is never asked for: when git needs one, its own words are shown.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cloneAddress } from '@oyakata/core'
import { t } from './i18n'

/** The folder a folder is in: its path without the last part (the path itself when it has none). */
export function parentFolder(path: string | undefined): string {
  if (!path) return ''
  const trimmed = path.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut > 0 ? trimmed.slice(0, cut) : trimmed
}

/** Why an address cannot be cloned, in words, or null when it can. */
export function addressProblem(text: string): string | null {
  const taken = cloneAddress(text)
  if (taken.ok || taken.reason === 'empty') return null
  return taken.reason === 'scheme' ? t('Only https and ssh addresses can be cloned.') : t('That is not a Git address.')
}

export function CloneFromUrl(props: { startIn: string; onDone: (folder: string) => void; onClose: () => void }) {
  const [address, setAddress] = useState('')
  const [parent, setParent] = useState(props.startIn)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ step: string; percent: number | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  const addressRef = useRef<HTMLInputElement>(null)
  useEffect(() => addressRef.current?.focus(), [])
  useEffect(() => window.oyakata.onCloneProgress(setProgress), [])
  // Leaving the page while it clones stops it, and takes away what it made.
  useEffect(() => () => { if (busyRef.current) void window.oyakata.cancelClone() }, [])

  const problem = addressProblem(address)
  const canStart = !busy && address.trim() !== '' && !problem && parent.trim() !== ''
  const start = () => {
    if (!canStart) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    setProgress(null)
    void window.oyakata.cloneRepository(address.trim(), parent.trim()).then((result) => {
      busyRef.current = false
      setBusy(false)
      if (result.ok) return props.onDone(result.folder)
      if (!result.cancelled) setError(t(result.error))
    }).catch(() => {
      busyRef.current = false
      setBusy(false)
      setError(t('Git could not clone it.'))
    })
  }
  const choose = () => void window.oyakata.pickFolder().then((p) => p && setParent(p))
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') { e.preventDefault(); start() }
    if (e.key === 'Escape' && !busy) { e.preventDefault(); props.onClose() }
  }

  return (
    <div className="clone-form" role="group" aria-label={t('Clone from URL…')}>
      <input
        ref={addressRef}
        className="pick-filter"
        aria-label={t('Git address')}
        placeholder="https://github.com/owner/repo.git"
        spellCheck={false}
        autoComplete="off"
        value={address}
        disabled={busy}
        onChange={(e) => { setAddress(e.target.value); setError(null) }}
        onKeyDown={keys}
      />
      <div className="clone-place">
        <input
          className="pick-filter"
          aria-label={t('Put it in')}
          placeholder={t('Folder to put it in')}
          spellCheck={false}
          value={parent}
          disabled={busy}
          onChange={(e) => { setParent(e.target.value); setError(null) }}
          onKeyDown={keys}
        />
        <button type="button" disabled={busy} onClick={choose}>{t('Choose…')}</button>
      </div>
      {problem && <p className="hint clone-problem" role="status">{problem}</p>}
      {busy && (
        <p className="hint" role="status">
          {progress ? `${progress.step}${progress.percent === null ? '…' : ` ${progress.percent}%`}` : t('Starting…')}
        </p>
      )}
      {error && <p className="hint clone-error" role="alert">{error}</p>}
      <div className="clone-actions">
        <button type="button" className="primary" disabled={!canStart} onClick={start}>{busy ? t('Cloning…') : t('Clone')}</button>
        <button type="button" onClick={() => { if (busy) void window.oyakata.cancelClone(); else props.onClose() }}>{t('Cancel')}</button>
      </div>
    </div>
  )
}
