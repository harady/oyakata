// "Folder over SSH or in WSL…" in the New session page's folder list: picks a machine (a name of the
// person's own ssh settings, a WSL distribution, or an address typed), connects to it, and then a
// folder there, which is given back as the one chosen. Nothing is put on a machine before the
// person agrees to it, and no password is asked for: `ssh` itself asks, in a terminal.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { placeText, usableMachineName, wslFolderOf, type Machine } from '@oyakata/core'
import type { FarFolders, MachineConnected, MachineList, MachineProgress } from '../../shared/api'
import { folderAbove, folderIn } from './farPath'
import { t } from './i18n'
import { macFolderText, useOnMac } from './onMac'

type Problem = Extract<MachineConnected, { ok: false }>
type Shown = Extract<FarFolders, { path: string }>

/** A folder in WSL chosen by its path as Windows writes it, and whether its distribution runs (null: not known). */
export interface WslFolder {
  machine: Machine
  path: string
  running: boolean | null
}

/**
 * The folder in WSL that `path` names as Windows writes it; the name of its distribution when no session
 * can run in that; null for any other path. The distribution is not started for it.
 */
export async function wslFolder(path: string): Promise<WslFolder | string | null> {
  const found = wslFolderOf(path)
  if (!found) return null
  const { wsl } = await window.oyakata.listMachines().catch(() => ({ wsl: [] }))
  // Windows takes its name in any case; WSL's own list has it as it is.
  const one = wsl.find((d) => d.name.toLowerCase() === found.machine.name.toLowerCase())
  return one ? { machine: { kind: 'wsl', name: one.name }, path: found.path, running: one.running } : found.machine.name
}

export const notInWslText = (name: string): string => t('WSL has no WSL 2 distribution named {name}.', { name })

/** Why a folder just picked cannot be taken where only one of this computer can: it is in WSL. Null when it can. Nothing is looked at on the disk. */
export const notHereText = (path: string): string | null => (wslFolderOf(path) ? t('A folder in WSL cannot be used here. To start a session in one, choose it on the New session page.') : null)

/** What the entry in the list is called: WSL is only on Windows. */
export const farFolderLabel = (): string => (window.oyakata.platform === 'win32' ? t('Folder over SSH or in WSL…') : t('Folder over SSH…'))

/** The machine an address typed names (`user@host`, a name, or the whole `ssh …`); null for none. */
export function typedMachine(text: string): Machine | null {
  const name = text.trim().replace(/^ssh\s+/, '')
  return usableMachineName(name) ? { kind: 'ssh', name } : null
}

/** Why a machine could not be connected to, in the app's language. */
export function machineProblemText(name: string, p: Problem): string {
  if (p.problem === 'system') return t('Sessions run on Linux, macOS and Windows (x64 or arm64) only for now. {name} is {system}.', { name, system: p.message })
  if (p.problem === 'download') return t('What {name} needs could not be downloaded: {error}', { name, error: p.message })
  if (p.problem === 'send') return t('Oyakata could not put its parts on {name}: {error}', { name, error: p.message })
  if (p.problem === 'runtime') return t('Oyakata’s parts do not run on {name}: {error}', { name, error: p.message })
  if (p.problem === 'sessions') return t('An earlier Oyakata still runs sessions on {name}. Close them, then connect again.', { name })
  return t('Could not connect to {name}: {error}', { name, error: p.message })
}

/** What the person agrees to before anything is put on a machine. */
export const firstTimeText = (name: string): string => t('Oyakata puts its parts (about 130 MB) in the .oyakata folder of your home on {name}, and downloads some of them from nodejs.org first. Agents are those installed on {name}.', { name })

/** How far connecting to a machine is, in words. */
export const connectingText = (name: string, progress: MachineProgress | null): string =>
  progress ? `${progress.step === 'download' ? t('Downloading…') : t('Sending to {name}…', { name })}${progress.percent === null ? '' : ` ${progress.percent}%`}` : t('Connecting to {name}…', { name })

export function FarFolder(props: {
  /** A folder to go to at once: connected to when its distribution runs, else once the person says so. */
  start?: WslFolder
  onDone: (folder: string) => void
  /** A repository is to be cloned into this folder there; not offered without it. */
  onClone?: (folder: string) => void
  onClose: () => void
  /** Opens a terminal with a command typed, which the person enters. */
  onTerminal: (title: string, line: string) => void
}) {
  const [machines, setMachines] = useState<MachineList | null>(null)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState<Machine | null>(props.start?.machine ?? null)
  const [step, setStep] = useState<'pick' | 'first' | 'connecting' | 'folders'>('pick')
  const [progress, setProgress] = useState<MachineProgress | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [path, setPath] = useState('')
  const [reading, setReading] = useState(false)
  const [folderProblem, setFolderProblem] = useState<{ said: string; denied?: boolean } | null>(null)
  // What was asked before the panel closed, or before another question, is not shown.
  const asked = useRef(0)
  useEffect(() => () => void asked.current++, [])
  useEffect(() => {
    let live = true
    void window.oyakata.listMachines().catch(() => ({ wsl: [], ssh: [] })).then((list) => live && setMachines(list))
    return () => { live = false }
  }, [])
  useEffect(() => window.oyakata.onMachineProgress(setProgress), [])

  const all: Machine[] = machines ? [...machines.wsl.map(({ name }): Machine => ({ kind: 'wsl', name })), ...machines.ssh.map((name): Machine => ({ kind: 'ssh', name }))] : []
  /** One that is stopped takes some seconds to start when connected to; nothing is said when it is not known. */
  const stateOf = (m: Machine): string | null => {
    const running = m.kind === 'wsl' ? machines?.wsl.find((d) => d.name === m.name)?.running : null
    return running === true ? t('Running') : running === false ? t('Stopped') : null
  }
  // A path of a folder in WSL, as Windows writes it, may be typed too.
  const typedWsl = wslFolderOf(typed)
  const typedIn = typedWsl && machines?.wsl.find((d) => d.name.toLowerCase() === typedWsl.machine.name.toLowerCase())
  const machine = typedWsl ? (typedIn ? { kind: 'wsl' as const, name: typedIn.name } : null) : typed.trim() ? typedMachine(typed) : picked
  // The folder that was asked for by its path, till another machine is chosen.
  const [start, setStart] = useState(props.start)
  const onMac = useOnMac(step === 'folders' ? machine : null)

  /** `take`: a folder that was named already, chosen once it is found there. */
  const open = (at: Machine, folder: string, take = false) => {
    const mine = ++asked.current
    setReading(true)
    setFolderProblem(null)
    void window.oyakata.machineFolders(at, folder).catch((err: unknown) => ({ problem: 'failed' as const, message: String(err) })).then((answer) => {
      if (mine !== asked.current) return
      setReading(false)
      if (take && 'path' in answer && !answer.drives) return props.onDone(placeText(at, answer.path))
      setStep('folders')
      if (take) setPath(folder)
      if ('path' in answer) {
        setShown(answer)
        setPath(answer.path)
      } else {
        setFolderProblem('message' in answer ? { said: answer.message } : answer.problem === 'missing' ? { said: t('There is no such folder.') } : { said: t('That folder cannot be opened.'), denied: true })
      }
    })
  }
  const connect = (agreed: boolean) => {
    if (!machine) return
    const named = typedWsl?.path ?? (typed.trim() ? undefined : start?.path)
    const mine = ++asked.current
    setPicked(machine)
    setProblem(null)
    setProgress(null)
    setStep('connecting')
    void window.oyakata.connectMachine(machine, agreed).catch((err: unknown): MachineConnected => ({ ok: false, problem: 'unreachable', message: String(err) })).then((answer) => {
      if (mine !== asked.current) return
      if (answer.ok) return open(machine, named ?? '', named !== undefined)
      if (answer.problem === 'first') return setStep('first')
      setProblem(answer)
      setStep('pick')
    })
  }
  useEffect(() => { if (props.start?.running) connect(false) }, [])
  const back = () => {
    asked.current++
    setStart(undefined)
    setStep('pick')
    setShown(null)
  }
  const keys = (enter: () => void) => (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') { e.preventDefault(); enter() }
    if (e.key === 'Escape') { e.preventDefault(); props.onClose() }
  }

  const name = machine?.name ?? ''
  const above = shown && folderAbove(shown.path)
  return (
    <div className="clone-form far-folder" role="group" aria-label={farFolderLabel()}>
      {step === 'pick' && (
        <>
          {all.length > 0 && (
            <div className="pick-list" role="radiogroup" aria-label={t('Connect to')}>
              {all.map((m) => (
                <button key={`${m.kind}:${m.name}`} type="button" className="pick-item" role="radio" aria-checked={m.kind === machine?.kind && m.name === machine.name} onClick={() => { setPicked(m); setStart(undefined); setTyped(''); setProblem(null) }}>
                  <span className="pi-text">
                    <span className="pi-label">{m.name}</span>
                    <span className="pi-detail">{m.kind === 'wsl' ? 'WSL' : 'SSH'}</span>
                  </span>
                  {stateOf(m) && <span className="pi-hint">{stateOf(m)}</span>}
                  {m.kind === machine?.kind && m.name === machine.name && <span className="pi-check" aria-hidden="true">✓</span>}
                </button>
              ))}
            </div>
          )}
          {machines && !all.length && <p className="hint">{t('No names were found in your SSH settings (~/.ssh/config). Type where to connect, as user@host.')}</p>}
          <input
            className="pick-filter"
            aria-label={t('SSH address')}
            placeholder="user@host"
            spellCheck={false}
            autoComplete="off"
            value={typed}
            onChange={(e) => { setTyped(e.target.value); setProblem(null) }}
            onKeyDown={keys(() => connect(false))}
          />
          {start && !typed.trim() && !problem && !start.running && (
            <p className="hint" role="status">{start.running === false ? t('{name} is stopped. Connect starts it and opens {folder}.', { name: start.machine.name, folder: start.path }) : t('Connect opens {folder} on {name}.', { name: start.machine.name, folder: start.path })}</p>
          )}
          {typedWsl && machines && !typedIn && <p className="hint clone-problem" role="status">{notInWslText(typedWsl.machine.name)}</p>}
          {typed.trim() && !typedWsl && !machine && <p className="hint clone-problem" role="status">{t('That is not an SSH address. For a port or a key, give it a name in ~/.ssh/config.')}</p>}
          {problem && <p className="hint clone-error" role="alert">{machineProblemText(name, problem)}</p>}
          <div className="clone-actions">
            {problem?.problem === 'unreachable' && machine?.kind === 'ssh' ? (
              <>
                <button type="button" className="primary" title={t('Opens a terminal with the command typed. You press Enter.')} onClick={() => props.onTerminal(t('Connect to {name}', { name }), `ssh ${name}`)}>{t('Try it in a terminal')}</button>
                <button type="button" onClick={() => connect(false)}>{t('Try again')}</button>
              </>
            ) : (
              <button type="button" className="primary" disabled={!machine} onClick={() => connect(false)}>{t('Connect')}</button>
            )}
            <button type="button" onClick={props.onClose}>{t('Cancel')}</button>
          </div>
        </>
      )}
      {step === 'first' && (
        <>
          <p className="hint">
            {firstTimeText(name)}
          </p>
          <div className="clone-actions">
            <button type="button" className="primary" autoFocus onClick={() => connect(true)}>{t('Put them there and connect')}</button>
            <button type="button" onClick={back}>{t('Cancel')}</button>
          </div>
        </>
      )}
      {step === 'connecting' && (
        <>
          <p className="hint" role="status">
            {connectingText(name, progress)}
          </p>
          <div className="clone-actions"><button type="button" onClick={back}>{t('Cancel')}</button></div>
        </>
      )}
      {step === 'folders' && machine && (
        <>
          <input
            className="pick-filter"
            aria-label={t('Folder on {name}', { name })}
            spellCheck={false}
            autoComplete="off"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={keys(() => {
              // As Windows writes it, too, when it is of this distribution.
              const wsl = machine.kind === 'wsl' ? wslFolderOf(path) : null
              open(machine, wsl?.machine.name.toLowerCase() === machine.name.toLowerCase() ? wsl.path : path.trim())
            })}
          />
          {folderProblem && <p className="hint clone-error" role="alert">{folderProblem.said}{folderProblem.denied && onMac && ` ${macFolderText()}`}</p>}
          {shown && (
            <div className="pick-list" role="group" aria-label={t('Folders in {folder}', { folder: shown.path })} aria-busy={reading}>
              {above && (
                <button type="button" className="pick-item" onClick={() => open(machine, above)}>
                  <span className="pi-text"><span className="pi-label">{t('Up one folder')}</span></span>
                </button>
              )}
              {shown.folders.map((f) => (
                <button key={f.name} type="button" className="pick-item" onClick={() => open(machine, folderIn(shown.path, f.name, shown.drives))}>
                  <span className="pi-text"><span className="pi-label">{f.name}</span></span>
                  {f.git && <span className="pi-hint">Git</span>}
                </button>
              ))}
              {!shown.folders.length && <p className="hint">{t('No folders in it')}</p>}
              {!!shown.more && <p className="hint">{t('{n} more folders are not listed. Type the path of one to open it.', { n: shown.more })}</p>}
            </div>
          )}
          <div className="clone-actions">
            {/* The folder shown, not one typed and not opened yet. */}
            <button type="button" className="primary" disabled={!shown || shown.drives || reading || path.trim() !== shown.path} onClick={() => shown && props.onDone(placeText(machine, shown.path))}>{t('Use this folder')}</button>
            {props.onClone && <button type="button" disabled={!shown || shown.drives || reading || path.trim() !== shown.path} onClick={() => shown && props.onClone?.(placeText(machine, shown.path))}>{t('Clone from URL…')}</button>}
            <button type="button" onClick={back}>{t('Back')}</button>
          </div>
        </>
      )}
    </div>
  )
}
