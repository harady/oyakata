// The New session page: what a pane shows while a session is being set up.
//
// A page in the pane, with a message box at the bottom and the model and
// permission chips under it. The agent is picked from a list, a plain shell
// included, and it starts as a chat (Enter) or in the terminal (Ctrl+Enter).
// The first message, if any, is sent once the agent has started, with any files
// dropped on the page or pasted into the box, as in the chat.

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import {
  folderName,
  hasChatView,
  hasLaunchOptions,
  VENDORS,
  vendorById,
  type ChatAttachment,
  type LaunchOptions,
  type Session,
  type SessionView,
  type VendorId,
} from '@oyakata/core'
import { SessionOptionsChips, useAgentCheck } from './agents'
import { AgentMark, BranchIcon } from './agentMark'
import { AttachmentList, useAttachments, useFileDrop } from './attachments'
import { t } from './i18n'

export function NewSessionPage(props: {
  session: Session
  /** Folders of earlier sessions, most recent first. */
  folders: string[]
  commandFor: (vendor: VendorId) => string
  onPickVendor: (vendor: VendorId) => void
  onPickFolder: (cwd: string) => void
  onOptions: (launch: LaunchOptions) => void
  /** Starts the session; resolves to why it could not (its worktree could not be made), or null. */
  onStart: (message: string, view: SessionView, attachments: readonly ChatAttachment[], useWorktree: boolean) => Promise<string | null>
  onToggleWorktree: (on: boolean) => void
}) {
  const { session } = props
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const label = vendorById(session.vendor).label
  const chat = hasChatView(session.vendor)
  const shell = session.vendor === 'shell'
  const ready = Boolean(session.cwd)
  const folders = session.cwd && !props.folders.includes(session.cwd) ? [session.cwd, ...props.folders] : props.folders
  // Files for the agent to start with. A plain shell takes none (a pasted path would run as a
  // command): files given to it are refused, and said so.
  const { attachments, loading, addFiles, remove } = useAttachments()
  const [refused, setRefused] = useState(false)
  const takeFiles = (files: File[]) => {
    if (shell) setRefused(true)
    else addFiles(files)
  }
  const { dropping, handlers: dropHandlers } = useFileDrop(takeFiles)
  const files = shell ? [] : attachments
  useEffect(() => {
    if (!shell) setRefused(false)
  }, [shell])
  // Started while a pasted image is still being saved: it starts once the file is in.
  const [queued, setQueued] = useState<SessionView | null>(null)
  // A worktree is offered for a folder in a git repository (undefined while that is being found out).
  const [repository, setRepository] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setRepository(undefined)
    if (session.cwd) void window.oyakata.repositoryRoot(session.cwd).then((root) => live && setRepository(root))
    return () => {
      live = false
    }
  }, [session.cwd])
  const worktree = Boolean(session.useWorktree) && typeof repository === 'string'
  // A folder outside git switches it off: it would read as off, yet be tried on starting.
  const { useWorktree } = session
  const { onToggleWorktree } = props
  useEffect(() => {
    if (repository === null && useWorktree) onToggleWorktree(false)
  }, [repository, useWorktree, onToggleWorktree])
  // Making the worktree takes a moment (the default branch is fetched first).
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => ref.current?.focus(), [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  const start = (view: SessionView) => {
    if (!ready || starting) return
    // Switched on, and whether the folder is in git is still being found out: not yet.
    if (session.useWorktree && repository === undefined) return
    if (loading && !shell) return setQueued(view)
    setFailed(null)
    setStarting(true)
    void props.onStart(text, view, files, worktree).then((error) => {
      setStarting(false)
      if (error) setFailed(error)
    })
  }
  useEffect(() => {
    if (queued === null || loading) return
    setQueued(null)
    start(queued)
  })
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while composing Japanese (or any IME) confirms the conversion; it must not start.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    start(e.ctrlKey || !chat ? 'terminal' : 'chat')
  }
  // A screenshot or a copied file pasted into the box is attached, not pasted as text.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files)
    if (!pasted.length) return
    e.preventDefault()
    takeFiles(pasted)
  }
  const chooseFolder = () => void window.oyakata.pickFolder().then((p) => p && props.onPickFolder(p))

  return (
    <div className={`new-page${dropping ? ' dropping' : ''}`} {...dropHandlers}>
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
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          {shell ? t('Files cannot be attached to a shell.') : t('Drop to attach')}
        </div>
      )}
      <div className="composer new-composer">
        {shell && (refused || attachments.length > 0) && (
          <div className="composer-note ask" role="status">
            {t('Files cannot be attached to a shell.')}
          </div>
        )}
        {failed && (
          <div className="composer-note ask" role="alert">
            {t('The worktree could not be made: {error}', { error: failed })}
          </div>
        )}
        <div className="composer-box">
          <AttachmentList attachments={files} onRemove={remove} />
          <textarea
            ref={ref}
            rows={2}
            value={text}
            placeholder={shell ? t('A command to run (optional)') : t('Describe a task for {agent} (optional)', { agent: label })}
            aria-label={shell ? t('Command to run') : t('First message to {agent}', { agent: label })}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <button
            className="primary start"
            disabled={!ready || starting}
            title={ready ? undefined : t('Choose a folder first')}
            onClick={() => start(chat ? 'chat' : 'terminal')}
          >
            {starting && worktree ? t('Making a worktree…') : chat ? t('Start chat') : t('Start')} {!starting && <kbd>↵</kbd>}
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
            {/* Its own folder and branch, so agents working on one repository do not step on each other. */}
            <button
              className={`options-chip worktree-chip ${worktree ? 'on' : ''}`}
              aria-pressed={worktree}
              disabled={!repository || starting}
              title={
                repository
                  ? t('Start in a new worktree of {repo}: a folder and a branch of its own, made from the default branch', { repo: folderName(repository) })
                  : t('A worktree needs a folder in a git repository')
              }
              onClick={() => props.onToggleWorktree(!worktree)}
            >
              <BranchIcon /> {t('Worktree')}
            </button>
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
