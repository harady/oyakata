// Finding text in a terminal (Ctrl+F), and the menu a right-click on a link
// in a terminal opens (open it, or copy it).

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MenuItem, MenuList } from './agents'
import { openFileWith, useEditors } from './files'
import { t } from './i18n'
import { openInBrowser } from './browser'
import { fileAddress } from '@oyakata/core'
import * as terminals from './terminalPool'

/**
 * A search box over a session's terminal, at its top right. Typing finds as you go, marking
 * every match; Enter and Shift+Enter go to the next and previous one, Esc closes it.
 * `focusRequest` puts the keyboard back in the box (Ctrl+F again).
 */
export function TerminalSearch(props: { sessionId: string; focusRequest: number; onClose: () => void }) {
  const { sessionId } = props
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [results, setResults] = useState<{ index: number; count: number } | null>(null)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => terminals.onSearchResults(sessionId, (index, count) => setResults({ index, count })), [sessionId])
  useEffect(() => {
    box.current?.focus()
    box.current?.select()
  }, [props.focusRequest])
  useEffect(() => {
    if (query) terminals.find(sessionId, query, { caseSensitive, regex, incremental: true }, 1)
    else {
      terminals.clearSearch(sessionId)
      setResults(null)
    }
  }, [sessionId, query, caseSensitive, regex])
  // The marks go with the box.
  useEffect(() => () => terminals.clearSearch(sessionId), [sessionId])
  const close = () => {
    props.onClose()
    terminals.focusSession(sessionId)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      terminals.find(sessionId, query, { caseSensitive, regex }, e.shiftKey ? -1 : 1)
    }
  }
  const count = !query ? '' : !results || results.count === 0 ? t('No results') : `${results.index + 1} / ${results.count}`
  return (
    <div className="terminal-search" role="search" onMouseDown={(e) => e.stopPropagation()}>
      <input
        ref={box}
        value={query}
        placeholder={t('Find')}
        aria-label={t('Find in the terminal')}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <span className="ts-count" aria-live="polite">
        {count}
      </span>
      <button className={`mini ${caseSensitive ? 'on' : ''}`} aria-pressed={caseSensitive} title={t('Match case')} onClick={() => setCaseSensitive(!caseSensitive)}>
        Aa
      </button>
      <button className={`mini ${regex ? 'on' : ''}`} aria-pressed={regex} title={t('Regular expression')} onClick={() => setRegex(!regex)}>
        .*
      </button>
      <button className="mini" title={t('Previous match (Shift+Enter)')} aria-label={t('Previous match')} disabled={!query} onClick={() => terminals.find(sessionId, query, { caseSensitive, regex }, -1)}>
        ↑
      </button>
      <button className="mini" title={t('Next match (Enter)')} aria-label={t('Next match')} disabled={!query} onClick={() => terminals.find(sessionId, query, { caseSensitive, regex }, 1)}>
        ↓
      </button>
      <button className="mini" title={t('Close (Esc)')} aria-label={t('Close')} onClick={close}>
        ×
      </button>
    </div>
  )
}

/** Says why a file could not be shown or opened (nothing when it was). */
function sayWhy(why: string): void {
  if (why) alert(t(why))
}

/** Open or copy a link a terminal shows (a web address or a file), at the pointer. */
/** Showing a file in its folder, in the words of the system's own file manager. */
export function revealLabel(): string {
  const platform = window.oyakata.platform
  return platform === 'win32' ? t('Reveal in File Explorer') : platform === 'darwin' ? t('Reveal in Finder') : t('Open Containing Folder')
}

export function TerminalLinkMenu(props: { link: terminals.TerminalLink; x: number; y: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    // Taken first: Esc closes the menu and must not reach the terminal, where it would stop the agent.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [onClose])
  const pick = (fn: () => void) => () => {
    onClose()
    fn()
  }
  const { link } = props
  const isUrl = link.kind === 'url'
  // What the app's browser opens of it: a web page's address, or an HTML file (made absolute from where it was printed).
  const absolute = /^([a-z]:[\\/]|[\\/])/i.test(link.target) ? link.target : `${(link.cwd ?? '').replace(/[\\/]+$/, '')}/${link.target}`
  const inApp = isUrl ? (/^https?:\/\//i.test(link.target) ? link.target : null) : /\.html?$/i.test(link.target) ? fileAddress(absolute) : null
  // The first editor installed here (VS Code, then Cursor, …).
  const editor = useEditors()[0]
  return (
    <div
      className="options-menu tab-menu link-menu"
      role="menu"
      aria-label={t('Link')}
      ref={ref}
      style={{ left: Math.min(props.x, window.innerWidth - 268), top: Math.min(props.y, window.innerHeight - 170) }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <MenuList>
        <MenuItem label={isUrl ? t('Open link') : t('Open file')} detail={link.target} onPick={pick(() => terminals.openTerminalLink(link))} />
        {/* A web page, or an HTML file: in the app's browser too, beside the session. */}
        {inApp && <MenuItem label={t('Open in Oyakata')} onPick={pick(() => openInBrowser(inApp))} />}
        {!isUrl && editor && (
          <MenuItem label={t('Open in {editor}', { editor: editor.label })} onPick={pick(() => void openFileWith(link.target, link.cwd, `editor:${editor.id}`).then(sayWhy))} />
        )}
        {!isUrl && <MenuItem label={revealLabel()} onPick={pick(() => void openFileWith(link.target, link.cwd, 'reveal').then(sayWhy))} />}
        {/* The file itself, to paste in the file manager; beside it, its path as text. */}
        {!isUrl && <MenuItem label={t('Copy')} detail={t('The file itself, to paste')} onPick={pick(() => void window.oyakata.copyFile(link.target).then(sayWhy))} />}
        <MenuItem label={isUrl ? t('Copy link') : t('Copy path')} onPick={pick(() => window.oyakata.copyText(link.target))} />
      </MenuList>
    </div>
  )
}
