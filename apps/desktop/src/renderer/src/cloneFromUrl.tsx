// "Clone from URL…" in the New session page's folder list: asks for a Git address and the folder to
// put it in, shows how far git is, and gives the new folder back as the one chosen. Git is run by the
// main process (see main/gitClone.ts); nothing is asked of the person but the address and the place.
// A password is never asked for: when git needs one, its own words are shown.
//
// The place may be on another machine, or in WSL by its path as Windows writes it: git is then run
// there, once that machine is connected.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { addressHasPassword, addressWithoutPassword, cloneAddress, parsePlace, placeText, type Machine } from '@oyakata/core'
import type { MachineConnected, MachineProgress } from '../../shared/api'
import { connectingText, firstTimeText, machineProblemText, notInWslText, wslFolder } from './farFolder'
import { t } from './i18n'

/** Why an address cannot be cloned, in words, or null when it can. */
export function addressProblem(text: string): string | null {
  const taken = cloneAddress(text)
  if (taken.ok || taken.reason === 'empty') return null
  return taken.reason === 'scheme' ? t('Only https and ssh addresses can be cloned.') : t('That is not a Git address.')
}

export function CloneFromUrl(props: { startIn: string; onDone: (folder: string) => void; onClose: () => void }) {
  const [address, setAddress] = useState('')
  // The machine the folder is on, when not this computer, and its path there.
  const start = parsePlace(props.startIn)
  const [there, setThere] = useState<Machine | null>(start?.machine ?? null)
  const [parent, setParent] = useState(start?.machine ? start.path : props.startIn)
  /** The machine nothing was put on yet, while the person is asked. */
  const [first, setFirst] = useState<{ machine: Machine; path: string } | null>(null)
  /** The machine being connected to, and how far that is. */
  const [connecting, setConnecting] = useState<string | null>(null)
  const [parts, setParts] = useState<MachineProgress | null>(null)
  // What was asked before Cancel, or before the form closed, is not gone on with.
  const tries = useRef(0)
  useEffect(() => () => void tries.current++, [])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ step: string; percent: number | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  const addressRef = useRef<HTMLInputElement>(null)
  useEffect(() => addressRef.current?.focus(), [])
  useEffect(() => window.oyakata.onCloneProgress(setProgress), [])
  useEffect(() => window.oyakata.onMachineProgress(setParts), [])
  // Leaving the page while it clones stops it, and takes away what it made.
  useEffect(() => () => { if (busyRef.current) void window.oyakata.cancelClone() }, [])

  const problem = addressProblem(address)
  const canStart = !busy && address.trim() !== '' && !problem && parent.trim() !== ''
  const clone = (into: string) => {
    busyRef.current = true
    setBusy(true)
    setError(null)
    setProgress(null)
    const asked = address.trim()
    // A password or token in the address is not left in the field: it is used for this try only.
    if (addressHasPassword(asked)) setAddress(addressWithoutPassword(asked))
    void window.oyakata.cloneRepository(asked, into).then((result) => {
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
  const stopConnecting = () => {
    tries.current++
    setConnecting(null)
    setFirst(null)
    setBusy(false)
  }
  const cloneThere = async (machine: Machine, path: string, agreed: boolean) => {
    const mine = ++tries.current
    setFirst(null)
    setBusy(true)
    setError(null)
    setParts(null)
    setConnecting(machine.name)
    const answer = await window.oyakata.connectMachine(machine, agreed).catch((err: unknown): MachineConnected => ({ ok: false, problem: 'unreachable', message: String(err) }))
    if (mine !== tries.current) return
    setConnecting(null)
    if (answer.ok) return clone(placeText(machine, path))
    setBusy(false)
    if (answer.problem === 'first') setFirst({ machine, path })
    else setError(machineProblemText(machine.name, answer))
  }
  const begin = async () => {
    if (!canStart) return
    const into = parent.trim()
    if (there) return cloneThere(there, into, false)
    const mine = ++tries.current
    const wsl = await wslFolder(into)
    if (mine !== tries.current) return
    if (typeof wsl === 'string') return setError(notInWslText(wsl))
    if (wsl) return cloneThere(wsl.machine, wsl.path, false)
    clone(into)
  }
  const choose = () => void window.oyakata.pickFolder().then((p) => {
    if (!p) return
    setThere(null)
    setParent(p)
    setError(null)
  })
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') { e.preventDefault(); void begin() }
    if (e.key === 'Escape' && !busy) { e.preventDefault(); props.onClose() }
  }

  if (first) {
    return (
      <div className="clone-form" role="group" aria-label={t('Clone from URL…')}>
        <p className="hint">{firstTimeText(first.machine.name)}</p>
        <div className="clone-actions">
          <button type="button" className="primary" autoFocus onClick={() => void cloneThere(first.machine, first.path, true)}>{t('Put them there and connect')}</button>
          <button type="button" onClick={stopConnecting}>{t('Cancel')}</button>
        </div>
      </div>
    )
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
      {there && <p className="hint">{t('Folder on {name}', { name: there.name })}</p>}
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
          {connecting ? connectingText(connecting, parts) : progress ? `${progress.step}${progress.percent === null ? '…' : ` ${progress.percent}%`}` : t('Starting…')}
        </p>
      )}
      {error && <p className="hint clone-error" role="alert">{error}</p>}
      <div className="clone-actions">
        <button type="button" className="primary" disabled={!canStart} onClick={() => void begin()}>{busy ? t('Cloning…') : t('Clone')}</button>
        <button type="button" onClick={() => { if (connecting) stopConnecting(); else if (busy) void window.oyakata.cancelClone(); else props.onClose() }}>{t('Cancel')}</button>
      </div>
    </div>
  )
}
