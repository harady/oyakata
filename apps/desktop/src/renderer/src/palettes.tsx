// Windows over the app, opened by keys: the keyboard shortcut sheet (Ctrl+/),
// the jump palette (Ctrl+Shift+J), which finds any session and shows it, and
// the file palette (Ctrl+P), which finds a file of the session in use and opens
// it. All close with Esc or a click outside.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { folderName, jumpItems, quickOpenFiles, SHORTCUTS, vendorById, type AppState, type JumpItem, type SessionStatus, type ShortcutGroup } from '@oyakata/core'
import { STATUS_ICON } from './agentMark'
import { t } from './i18n'

/**
 * A window over the app. It takes the keyboard while open, so keys never reach the
 * terminal behind it (Esc there would stop the agent), and gives it back when closed.
 */
function Overlay(props: { label: string; className: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const onClose = useRef(props.onClose)
  onClose.current = props.onClose
  // Read while rendering, before a box inside takes the focus.
  const [back] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onClose.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (back?.isConnected) back.focus()
    }
  }, [back])
  return (
    <div className="palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`palette ${props.className}`} role="dialog" aria-label={props.label} tabIndex={-1} ref={box}>
        {props.children}
      </div>
    </div>
  )
}

/** The files opened from the palette lately, by folder, latest first (while the app runs). */
const openedLately = new Map<string, string[]>()

/**
 * Finds a file of a session's folder by a few letters of it and opens it (Ctrl+P). The folder's
 * files are read once, when the palette opens: the files git knows and the new ones it does not
 * ignore (outside git, a walk of the folder).
 */
export function QuickOpen(props: { folder: string; onOpen: (path: string) => void; onClose: () => void }) {
  const { folder } = props
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [files, setFiles] = useState<readonly string[] | null>(null)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    let live = true
    void window.oyakata.composerFiles(folder).then(
      (found) => live && setFiles(found),
      () => live && setFiles([]),
    )
    return () => {
      live = false
    }
  }, [folder])
  const items = useMemo(() => (files ? quickOpenFiles(files, query, openedLately.get(folder) ?? []) : []), [files, query, folder])
  const at = Math.min(index, Math.max(0, items.length - 1))
  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  const open = (rel: string | undefined) => {
    if (!rel) return
    openedLately.set(folder, [rel, ...(openedLately.get(folder) ?? []).filter((p) => p !== rel)].slice(0, 20))
    props.onClose()
    const sep = folder.includes('\\') ? '\\' : '/'
    props.onOpen(`${folder.replace(/[\\/]+$/, '')}${sep}${rel.replace(/\//g, sep)}`)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) setIndex((at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      open(items[at])
    }
  }
  return (
    <Overlay label={t('Open a file')} className="jump-palette quick-open" onClose={props.onClose}>
      <input
        className="palette-input"
        autoFocus
        value={query}
        placeholder={t('Search files in {folder} by name', { folder: folderName(folder) })}
        aria-label={t('Open a file')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <ul className="palette-list" role="listbox" ref={list}>
        {items.map((rel, i) => {
          const name = rel.slice(rel.lastIndexOf('/') + 1)
          const dir = rel.slice(0, rel.length - name.length).replace(/\/$/, '')
          return (
            <li
              key={rel}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                open(rel)
              }}
            >
              <span className="palette-title">{name}</span>
              <span className="palette-meta">{dir}</span>
            </li>
          )
        })}
        {files === null && <li className="palette-empty">{t('Loading…')}</li>}
        {files !== null && items.length === 0 && <li className="palette-empty">{t('No files found')}</li>}
      </ul>
    </Overlay>
  )
}

const GROUPS: readonly ShortcutGroup[] = ['Sessions and tabs', 'Panes', 'Chat', 'Window']

/** Every keyboard shortcut, by what it is for. */
export function ShortcutSheet(props: { onClose: () => void }) {
  return (
    <Overlay label={t('Keyboard shortcuts')} className="shortcut-sheet" onClose={props.onClose}>
      <div className="palette-head">
        <h1>{t('Keyboard shortcuts')}</h1>
        <button className="mini" aria-label={t('Close')} onClick={props.onClose}>
          ×
        </button>
      </div>
      <div className="shortcut-groups">
        {GROUPS.map((group) => (
          <section key={group}>
            <h2>{t(group)}</h2>
            <dl>
              {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                <div key={s.keys} className="shortcut-row">
                  <dt>{t(s.label)}</dt>
                  <dd>
                    <kbd>{s.keys}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Overlay>
  )
}

/**
 * Finds a session and shows it. With nothing typed it lists the sessions most worth going
 * to, waiting on the user first; Ctrl+1 to Ctrl+6 go straight to those rows.
 */
export function JumpPalette(props: {
  state: AppState
  statusOf: (sessionId: string) => SessionStatus
  currentSessionId: string | null
  onJump: (item: JumpItem) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  // The list of recent sessions is fixed while the palette is open, so rows do not move under the cursor.
  const recent = useMemo(() => jumpItems(props.state, props.statusOf, '', props.currentSessionId), [])
  const items = query.trim() ? jumpItems(props.state, props.statusOf, query, props.currentSessionId) : recent
  const at = Math.min(index, Math.max(0, items.length - 1))
  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  const jump = (item: JumpItem | undefined) => {
    if (!item) return
    props.onClose()
    props.onJump(item)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) setIndex((at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      jump(items[at])
    } else if (e.ctrlKey && /^[1-6]$/.test(e.key)) {
      e.preventDefault()
      jump(items[Number(e.key) - 1])
    }
  }
  return (
    <Overlay label={t('Jump to a session')} className="jump-palette" onClose={props.onClose}>
      <input
        className="palette-input"
        autoFocus
        value={query}
        placeholder={t('Search sessions by title, agent or folder')}
        aria-label={t('Jump to a session')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {!query.trim() && items.length > 0 && <p className="palette-section">{t('Recent sessions')}</p>}
      <ul className="palette-list" role="listbox" ref={list}>
        {items.map((item, i) => (
          <li
            key={item.session.id}
            role="option"
            aria-selected={i === at}
            className={i === at ? 'on' : ''}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => {
              e.preventDefault()
              jump(item)
            }}
          >
            <span className={`palette-mark ts-${item.status}`} aria-hidden>
              {STATUS_ICON[item.status]}
            </span>
            <span className="palette-title">{item.session.title}</span>
            <span className="palette-meta">
              {[vendorById(item.session.vendor).label, folderName(item.session.cwd), item.workbenchName].filter(Boolean).join(' · ')}
            </span>
            {!query.trim() && i < 6 && <kbd className="palette-digit">Ctrl+{i + 1}</kbd>}
          </li>
        ))}
        {items.length === 0 && <li className="palette-empty">{t('No sessions found')}</li>}
      </ul>
    </Overlay>
  )
}
