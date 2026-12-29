// Finding text in a terminal (Ctrl+F), and the menu a right-click on a link
// in a terminal opens (open it, or copy it).

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MenuItem, MenuList, menuKeys } from './agents'
import { NOT_FOUND_THERE, openFileWith, useEditors } from './files'
import { t } from './i18n'
import { openInBrowser } from './browserOpen'
import { downloadFar } from './farDownload'
import { farFile, farPlace } from './farFile'
import { farLinkText, openFromSession } from './farLinks'
import { fileAddress, folderName, insidePath, isHere, machineKey, parsePlace } from '@oyakata/core'
import { editorOpens } from '../../shared/openThere'
import { insertChatReference } from './chatDraft'
import * as terminals from './terminalPool'
import { ATTACH_EVENT, chatTakesFiles } from './attachments'
import { useInWindow, useMenuDismiss } from './popup'

/** The search counts no further than this (its default limit of marked matches), and gives no number to one past it. */
const COUNTED_MAX = 1000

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
  const total = results && results.count >= COUNTED_MAX ? `${COUNTED_MAX}+` : results?.count
  const count = !query ? '' : !results || results.count === 0 ? t('No results') : results.index < 0 ? total : `${results.index + 1} / ${total}`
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
      <button className={`mini ${caseSensitive ? 'on' : ''}`} aria-pressed={caseSensitive} title={t('Match case')} aria-label={t('Match case')} onClick={() => setCaseSensitive(!caseSensitive)}>
        Aa
      </button>
      <button className={`mini ${regex ? 'on' : ''}`} aria-pressed={regex} title={t('Regular expression')} aria-label={t('Regular expression')} onClick={() => setRegex(!regex)}>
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

/**
 * A file's full path, written with the separator its folder uses, and its path from that folder
 * (null when it is not inside it).
 */
export function pathsOf(absolute: string, folder: string | undefined): { full: string; relative: string | null } {
  const sep = /\\/.test(folder ?? absolute) ? '\\' : '/'
  const full = absolute.replace(/[\\/]+/g, sep)
  if (!folder) return { full, relative: null }
  const root = folder.replace(/[\\/]+$/, '').replace(/[\\/]+/g, sep)
  // Windows paths are the same in any case.
  const same = sep === '\\' ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b
  const inside = full.length > root.length + 1 && full[root.length] === sep && same(full.slice(0, root.length), root)
  return { full, relative: inside ? full.slice(root.length + 1) : null }
}

/** Showing a file in its folder, in the words of the system's own file manager. */
export function revealLabel(): string {
  const platform = window.oyakata.platform
  return platform === 'win32' ? t('Reveal in File Explorer') : platform === 'darwin' ? t('Reveal in Finder') : t('Open containing folder')
}

/** Open or copy a link a terminal shows (a web address or a file), at the pointer. */
/** `chatSession`: the session whose chat a file can be attached to (the one it was printed in, or for the file tree, the one in use), and `chatFolder` its folder. */
export function TerminalLinkMenu(props: {
  link: terminals.TerminalLink
  x: number
  y: number
  chatSession: string | null
  chatFolder?: string
  onPreviewHtml: (path: string) => void
  onOpenBrowser?: (url: string) => void
  keepUrlMenuOnCopy?: boolean
  onQuickCommands?: () => void
  fileActions?: readonly { label: string; run: () => void }[]
  /** It is a folder, not a file, as far as is known. */
  isFolder?: boolean
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  const { link } = props
  const isUrl = link.kind === 'url'
  const editors = useEditors()
  // Kept inside the window by its size as drawn (its items depend on the link), before it shows.
  const at = useInWindow(ref, props.x, props.y)
  useMenuDismiss(ref, onClose)
  const pick = (fn: () => void) => () => {
    onClose()
    fn()
  }
  // What the app's browser opens of it: a web page's address, or an HTML file (made absolute from where it was printed).
  const far = isUrl ? null : farFile(link.target, link.cwd)
  const absolute = far?.place ?? (/^([a-z]:[\\/]|[\\/])/i.test(link.target) ? link.target : `${(link.cwd ?? '').replace(/[\\/]+$/, '')}/${link.target}`)
  const inApp = isUrl ? (/^https?:\/\//i.test(link.target) ? link.target : null) : !far && /\.html?$/i.test(link.target) ? fileAddress(absolute) : null
  const paths = isUrl ? null : { ...pathsOf(absolute, link.cwd), ...(far ? { full: far.path } : {}) }
  const previewable = !far && paths?.relative && insidePath(paths.relative) && /\.html?$/i.test(absolute)
  // A file of another machine is opened here to read. Of the programs of this computer, only an editor that
  // connects to that machine by itself is given it.
  const here = !isUrl && !far
  const chat = paths && props.chatSession && chatTakesFiles(props.chatSession) && (here || (props.chatFolder && machineKey(props.chatFolder) === machineKey(isHere(link.target) ? (link.cwd ?? '') : link.target))) ? props.chatSession : null
  /** Does it with where the file is there, or says that it is not found. */
  const withPlace = (then: (place: string) => void) => void farPlace(link.target, link.cwd).then((place) => (place ? then(place) : sayWhy(NOT_FOUND_THERE)))
  const attach = (sessionId: string, full: string) => {
    if (!far) return window.dispatchEvent(new CustomEvent(ATTACH_EVENT, { detail: { sessionId, paths: [full] } }))
    // It is there already: the agent is told where, as by one picked after an @. The space ends it, so
    // that the files after the @ are not offered, and Enter sends.
    withPlace((place) => insertChatReference(sessionId, `@${pathsOf(place, props.chatFolder).relative?.replaceAll('\\', '/') ?? parsePlace(place)?.path ?? place} `))
  }
  const openIn = (how: `editor:${string}`) => {
    if (!far) return void openFileWith(link.target, link.cwd, how, link.position).then(sayWhy)
    withPlace((place) => void openFileWith(place, undefined, how, link.position ?? (props.isFolder ? undefined : { line: 1 })).then(sayWhy))
  }
  return (
    <div
      className="options-menu tab-menu link-menu"
      role="menu"
      aria-label={t('Link')}
      ref={ref}
      style={at}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        <MenuItem label={isUrl ? t('Open link') : t('Open file')} detail={(isUrl && farLinkText(link.target, link.sessionId)) || link.target} onPick={pick(() => terminals.openTerminalLink(link))} />
        {/* A web page, or an HTML file: in the app's browser too, beside the session. */}
        {previewable && <MenuItem label={t('Open preview to the side')} onPick={pick(() => props.onPreviewHtml(absolute))} />}
        {inApp && <MenuItem label={t('Open in Oyakata')} onPick={pick(() => openFromSession(inApp, link.sessionId, props.onOpenBrowser ?? openInBrowser))} />}
        {!isUrl && editors.filter((editor) => !far || editorOpens(editor.id, far.place)).map((editor) => (
          <MenuItem key={editor.id} label={t('Open in {editor}', { editor: editor.label })} onPick={pick(() => openIn(`editor:${editor.id}`))} />
        ))}
        {here && <MenuItem label={revealLabel()} onPick={pick(() => void openFileWith(link.target, link.cwd, 'reveal').then(sayWhy))} />}
        {/* One of another machine is saved on this computer first. */}
        {far && !props.isFolder && <MenuItem label={t('Download…')} onPick={pick(() => withPlace((place) => void downloadFar(place)))} />}
        {/* To the agent: the file in the chat's message box, as if dropped on it. */}
        {chat && paths && <MenuItem label={t('Attach to chat')} onPick={pick(() => attach(chat, paths.full))} />}
        {/* The file itself, to paste in the file manager; beside it, its path as text. */}
        {here && <MenuItem label={t('Copy')} detail={t('The file itself, to paste')} onPick={pick(() => void window.oyakata.copyFile(link.target).then(sayWhy))} />}
        {paths ? (
          <>
            <MenuItem label={t('Copy path')} onPick={pick(() => window.oyakata.copyText(paths.full))} />
            {/* From the session's folder (or where the terminal printed it); not for a file outside it. */}
            {paths.relative && <MenuItem label={t('Copy relative path')} detail={paths.relative} onPick={pick(() => window.oyakata.copyText(paths.relative!))} />}
            <MenuItem label={t('Copy file name')} onPick={pick(() => window.oyakata.copyText(folderName(paths.full)))} />
          </>
        ) : (
          <MenuItem label={t('Copy link')} onPick={() => {
            if (!props.keepUrlMenuOnCopy) onClose()
            window.oyakata.copyText(link.target)
          }} />
        )}
        {props.onQuickCommands && <><hr /><MenuItem label={t('Quick commands…')} onPick={pick(props.onQuickCommands)} /></>}
        {props.fileActions?.length ? <>
          <hr />
          {props.fileActions.map(({ label, run }) => <MenuItem key={label} label={t(label)} onPick={pick(run)} />)}
        </> : null}
      </MenuList>
    </div>
  )
}
