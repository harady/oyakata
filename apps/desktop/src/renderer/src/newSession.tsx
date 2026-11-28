// The New session page: what a pane shows while a session is being set up.
//
// The page follows the Claude desktop app's Code tab (a page in the pane, a
// message box at the bottom with the model and permission chips under it). The
// agent is picked from a list, a plain shell included, as in Orca's New Tab
// menu, and it starts as a chat (Enter) or in the terminal (Ctrl+Enter), as
// Orca offers. The first message, if any, is sent once the agent has started.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  folderName,
  hasChatView,
  hasLaunchOptions,
  VENDORS,
  vendorById,
  type LaunchOptions,
  type Session,
  type SessionView,
  type VendorId,
} from '@oyakata/core'
import { SessionOptionsChips, useAgentCheck } from './agents'
import { AgentMark } from './agentMark'
import { t } from './i18n'

export function NewSessionPage(props: {
  session: Session
  /** Folders of earlier sessions, most recent first. */
  folders: string[]
  commandFor: (vendor: VendorId) => string
  onPickVendor: (vendor: VendorId) => void
  onPickFolder: (cwd: string) => void
  onOptions: (launch: LaunchOptions) => void
  onStart: (message: string, view: SessionView) => void
}) {
  const { session } = props
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const label = vendorById(session.vendor).label
  const chat = hasChatView(session.vendor)
  const shell = session.vendor === 'shell'
  const ready = Boolean(session.cwd)
  const folders = session.cwd && !props.folders.includes(session.cwd) ? [session.cwd, ...props.folders] : props.folders

  useEffect(() => ref.current?.focus(), [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  const start = (view: SessionView) => {
    if (ready) props.onStart(text, view)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while composing Japanese (or any IME) confirms the conversion; it must not start.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    start(e.ctrlKey || !chat ? 'terminal' : 'chat')
  }
  const chooseFolder = () => void window.oyakata.pickFolder().then((p) => p && props.onPickFolder(p))

  return (
    <div className="new-page">
      <div className="new-scroll">
        <div className="new-picks">
          <section className="new-card" aria-label={t('Agent')}>
            <h3>{t('Agent')}</h3>
            <div className="pick-list" role="radiogroup" aria-label={t('Agent')}>
              {VENDORS.map((v) => (
                <AgentOption
                  key={v.id}
                  vendor={v.id}
                  command={props.commandFor(v.id)}
                  checked={v.id === session.vendor}
                  onPick={() => props.onPickVendor(v.id)}
                />
              ))}
            </div>
          </section>
          <section className="new-card" aria-label={t('Folder')}>
            <h3>{t('Folder')}</h3>
            <div className="pick-list" role="radiogroup" aria-label={t('Folder')}>
              {folders.map((f) => (
                <button
                  key={f}
                  className="pick-item"
                  role="radio"
                  aria-checked={f === session.cwd}
                  title={f}
                  onClick={() => props.onPickFolder(f)}
                >
                  <span className="pi-text">
                    <span className="pi-label">{folderName(f)}</span>
                    <span className="pi-detail">{f}</span>
                  </span>
                  {f === session.cwd && (
                    <span className="pi-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
              <button className="pick-item more" onClick={chooseFolder}>
                <span className="pi-text">
                  <span className="pi-label">{t('Choose a folder…')}</span>
                </span>
              </button>
            </div>
          </section>
        </div>
      </div>
      <div className="composer new-composer">
        <div className="composer-box">
          <textarea
            ref={ref}
            rows={2}
            value={text}
            placeholder={shell ? t('A command to run (optional)') : t('Describe a task for {agent} (optional)', { agent: label })}
            aria-label={shell ? t('Command to run') : t('First message to {agent}', { agent: label })}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button
            className="primary start"
            disabled={!ready}
            title={ready ? undefined : t('Choose a folder first')}
            onClick={() => start(chat ? 'chat' : 'terminal')}
          >
            {chat ? t('Start chat') : t('Start')} <kbd>↵</kbd>
          </button>
        </div>
        <div className="new-foot">
          {chat ? (
            <button className="link-button" disabled={!ready} onClick={() => start('terminal')}>
              {t('Start in the terminal')} <kbd>Ctrl+↵</kbd>
            </button>
          ) : (
            <span />
          )}
          {!ready && <span className="new-note">{t('Choose a folder to start in.')}</span>}
          <span className="new-chips">
            {hasLaunchOptions(session.vendor) && (
              <SessionOptionsChips
                session={session}
                status="not-started"
                command={props.commandFor(session.vendor)}
                onApply={(launch) => props.onOptions(launch)}
              />
            )}
          </span>
        </div>
      </div>
    </div>
  )
}

/** One agent in the list, with whether it is installed and signed in, in words. */
function AgentOption(props: { vendor: VendorId; command: string; checked: boolean; onPick: () => void }) {
  const { check } = useAgentCheck(props.vendor, props.command)
  const v = vendorById(props.vendor)
  const note =
    props.vendor === 'shell'
      ? t('A plain terminal')
      : !hasLaunchOptions(props.vendor)
        ? ''
        : !check
          ? t('Checking…')
          : check.installed === false
            ? t('Not installed')
            : check.signIn === 'signed-out'
              ? t('Not signed in')
              : ''
  return (
    <button
      className={`pick-item agent ${check?.installed === false && props.vendor !== 'shell' && hasLaunchOptions(props.vendor) ? 'missing' : ''}`}
      role="radio"
      aria-checked={props.checked}
      data-vendor={props.vendor}
      title={props.vendor === 'shell' ? undefined : t('Runs {command}', { command: props.command })}
      onClick={props.onPick}
    >
      <AgentMark vendor={props.vendor} size={16} />
      <span className="pi-text">
        <span className="pi-label">{props.vendor === 'shell' ? t('Shell') : v.label}</span>
      </span>
      {note && <span className="pi-hint">{note}</span>}
      {props.checked && (
        <span className="pi-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  )
}
