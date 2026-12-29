// Windows over the app, opened by keys: the keyboard shortcut sheet (Ctrl+/),
// the jump palette (Ctrl+Shift+J), which finds any session and shows it (and a workbench by its
// name, and a past conversation of an agent, to resume it), and
// the file palette (Ctrl+P), which finds a file of the session in use and opens
// it. All close with Esc or a click outside.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import {
  commandKey,
  folderName,
  worktreeLabel,
  isFolderIn,
  isHere,
  isMac,
  jumpItems,
  jumpWorkbenches,
  keysForPlatform,
  normalizeKeyCombo,
  parsePlace,
  pastConversationMatches,
  pressedKeys,
  projectFolder,
  listedProjectKey,
  projectKey,
  quickOpenFiles,
  RECENT_JUMPS,
  SHORTCUTS,
  shortcutKeysNow,
  shortcutKeysTakenBy,
  STATUS_LABEL,
  vendorById,
  worktreeNameFrom,
  type AppState,
  type JumpItem,
  type PastConversation,
  type Session,
  type SessionStatus,
  type ShortcutGroup,
  type ShortcutId,
  type ShortcutKeyChoices,
  type Workbench,
  sessionsInLayout,
  withFarConversations,
  withSessionNames,
} from '@oyakata/core'
import type { FileContentMatch, FileContentSearch, WordsLook, WorktreeList } from '../../shared/api'
import { AgentMark, STATUS_ICON } from './agentMark'
import { PlusIcon, WindowIcon } from './badges'
import { onPointerMoved } from './pointerMoved'
import { readsReconnecting } from './reconnecting'
import { matchAppShortcut } from './shortcutChoices'
import { menuKeys, MenuItem, MenuList } from './agents'
import { conversationKey, HISTORY_STEP } from './history'
import { HISTORY_MAX } from '../../shared/api'
import { EditorDocument } from './editorDocument'
import { shownStatusOf } from './terminalPool'
import { t } from './i18n'
import { knownPlace, placeAnswered, useSameProjects } from './sameProjects'

/**
 * A window over the app. It takes the keyboard while open, so keys never reach the
 * terminal behind it (Esc there would stop the agent), and gives it back when closed.
 */
export function Overlay(props: { label: string; className: string; onClose: () => void; onEscape?: (event: globalThis.KeyboardEvent) => void; restoreFocus?: RefObject<boolean>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const { restoreFocus } = props
  const onEscape = useRef(props.onEscape ?? props.onClose)
  onEscape.current = props.onEscape ?? props.onClose
  // Read while rendering, before a box inside takes the focus.
  const [back] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onEscape.current(e)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (restoreFocus?.current !== false && back?.isConnected) back.focus()
    }
  }, [back, restoreFocus])
  // Tab and Shift+Tab go round inside the window: they never reach the app behind it. A key a box
  // inside has taken for itself (Tab in the jump palette opens the project filter) is left alone.
  const keepTabInside = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return
    const stops = [...(box.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]') ?? [])]
      .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0)
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const last = stops.length - 1
    if (e.shiftKey ? at <= 0 : at === last) {
      e.preventDefault()
      stops[e.shiftKey ? last : 0]!.focus()
    }
  }
  return (
    <div className="palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`palette ${props.className}`} role="dialog" aria-label={props.label} tabIndex={-1} ref={box} onKeyDown={keepTabInside}>
        {props.children}
      </div>
    </div>
  )
}

/** The files opened from the palette lately, by folder, latest first (while the app runs). */
const openedLately = new Map<string, string[]>()

const fileIn = (folder: string, rel: string) => {
  const sep = folder.includes('\\') ? '\\' : '/'
  return `${folder.replace(/[\\/]+$/, '')}${sep}${rel.replace(/\//g, sep)}`
}

/**
 * Finds a file of a session's folder by a few letters of it and opens it (Ctrl+P). The folder's
 * files are read once, when the palette opens: the files git knows and the new ones it does not
 * ignore (outside git, a walk of the folder).
 */
export function QuickOpen(props: { folder: string; initialQuery?: string; onOpen: (path: string) => void; onClose: () => void }) {
  const { folder } = props
  const [query, setQuery] = useState(props.initialQuery ?? '')
  const [index, setIndex] = useState(0)
  const [files, setFiles] = useState<readonly string[] | null>(null)
  // Those of a folder on another machine are listed there, only while it is connected.
  const [apart, setApart] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    let live = true
    void window.oyakata.composerFiles(folder).then(
      (found) => live && setFiles(found),
      () => {
        if (!live) return
        setApart(!isHere(folder))
        setFiles([])
      },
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
    props.onOpen(fileIn(folder, rel))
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
              onMouseMove={onPointerMoved(() => setIndex(i))}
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
        {files !== null && items.length === 0 && <li className="palette-empty">{apart ? t('Not connected to {machine}. Open or restart a session there to connect.', { machine: parsePlace(folder)?.machine?.name ?? '' }) : t('No files found')}</li>}
      </ul>
    </Overlay>
  )
}

interface TextFound { query: string; look: WordsLook; result?: FileContentSearch }
/** What was looked for last in each project, with what was found (while the app runs). */
const lookedForLately = new Map<string, { query: string; look: WordsLook; found?: TextFound; index: number }>()
const sameLook = (a: WordsLook, b: WordsLook) => !a.matchCase === !b.matchCase && !a.wholeWord === !b.wholeWord && !a.regex === !b.regex

/** Where the match chosen of `before` is in `now`, though lines were added above it; the same place in the list when it is gone. */
export function sameMatchAt(before: readonly FileContentMatch[], now: readonly FileContentMatch[], index: number): number {
  const was = before[index]
  let at = -1
  now.forEach((match, i) => {
    if (was && match.path === was.path && match.excerpt === was.excerpt &&
      (at === -1 || Math.abs(match.line - was.line) < Math.abs(now[at]!.line - was.line))) at = i
  })
  return at === -1 ? Math.max(0, Math.min(index, now.length - 1)) : at
}

/**
 * Search on Enter, then use the same keys as Quick Open to open a match at its line. Opened again,
 * it is as it was left, and what was found is looked for once more behind it: the files may have changed.
 */
export function FileContentPalette(props: {
  folder: string
  onOpen: (path: string, match: FileContentMatch) => void
  onClose: () => void
}) {
  const { folder } = props
  const [left] = useState(() => lookedForLately.get(folder))
  const [query, setQuery] = useState(left?.query ?? '')
  const [look, setLook] = useState<WordsLook>(left?.look ?? {})
  const [lookingFor, setLookingFor] = useState<TextFound | null>(null)
  const pending = !!lookingFor
  const [found, setFound] = useState<TextFound | undefined>(left?.found)
  const [stale, setStale] = useState(false)
  const [index, setIndex] = useState(left?.index ?? 0)
  useEffect(() => void lookedForLately.set(folder, { query, look, found, index }), [folder, query, look, found, index])
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const restoreFocus = useRef(true)
  const value = query.trim()
  const settled = found?.query === value && sameLook(found.look, look) ? found : undefined
  const matches = settled?.result?.matches ?? []
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, settled])
  const choose = (match: FileContentMatch) => {
    const path = fileIn(props.folder, match.path)
    const doc = EditorDocument.find(path)
    if (doc?.dirty && !doc.searchPosition(match)) {
      setStale(true)
      return
    }
    restoreFocus.current = false
    props.onClose()
    props.onOpen(path, match)
  }
  // Only the search asked for last says what was found.
  const asked = useRef(0)
  const search = async (how: WordsLook) => {
    // Asked for once more while it is looked for: it goes on.
    if (!value || (lookingFor?.query === value && sameLook(lookingFor.look, how))) return
    const mine = ++asked.current
    setLookingFor({ query: value, look: how })
    setIndex(0)
    const result = await window.oyakata.findFileContents(folder, value, how).catch(() => undefined)
    if (mine !== asked.current) return
    setFound({ query: value, look: how, result })
    setLookingFor(null)
  }
  useEffect(() => {
    input.current?.select()
    const shown = left?.found
    if (!shown?.result) return
    const mine = asked.current
    void window.oyakata.findFileContents(folder, shown.query, shown.look).then((result) => {
      if (mine !== asked.current || JSON.stringify(result) === JSON.stringify(shown.result)) return
      setFound({ ...shown, result })
      setIndex((i) => sameMatchAt(shown.result!.matches, result.matches, i))
    }, () => {})
    return () => void asked.current++
  }, [folder, left])
  const toggle = (name: keyof WordsLook) => {
    const next = { ...look, [name]: !look[name] }
    setLook(next)
    setStale(false)
    // What was looked for already is looked for anew; words still being typed wait for Enter.
    if (settled || pending) void search(next)
  }
  const toggleButton = (name: keyof WordsLook, sign: string, label: string) => (
    <button type="button" className={`mini ${look[name] ? 'on' : ''}`} aria-pressed={!!look[name]} title={label} aria-label={label}
      onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(name)}>{sign}</button>
  )
  return (
    <Overlay label={t('Find text in project files')} className="jump-palette quick-open" onClose={props.onClose} restoreFocus={restoreFocus}>
      <div className="palette-find">
        <input ref={input} className="palette-input" autoFocus value={query} maxLength={200}
          aria-label={t('Find text in project files')} placeholder={t('Enter text to find in {folder}', { folder: folderName(folder) })}
          onChange={(e) => { setQuery(e.currentTarget.value); setIndex(0); setStale(false) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && matches.length) {
              e.preventDefault()
              setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              if (matches[index]) choose(matches[index])
              else void search(look)
            }
          }} />
        {toggleButton('matchCase', 'Aa', t('Match case'))}
        {toggleButton('wholeWord', 'ab', t('Match whole word'))}
        {toggleButton('regex', '.*', t('Regular expression'))}
      </div>
      {stale && <p className="palette-empty" role="alert">{t('This result could not be located in the unsaved edits.')}</p>}
      <ul className="palette-list" role="listbox" ref={list}>
        {matches.map((match, i) => (
          <li key={match.path + ':' + match.line} role="option" aria-selected={i === index} className={i === index ? 'on' : ''}
            onMouseMove={onPointerMoved(() => setIndex(i))} onMouseDown={(e) => { e.preventDefault(); choose(match) }}>
            <span className="palette-title">{match.excerpt}</span>
            <span className="palette-meta">{match.path}:{match.line}</span>
          </li>
        ))}
        {pending && <li className="palette-empty" role="status">{t('Searching files…')}</li>}
        {!pending && value && !settled && <li className="palette-empty" role="status">{t('Press Enter to search')}</li>}
        {!pending && settled && !matches.length && <li className="palette-empty" role="status">
          {t(!settled.result ? 'Could not search the folder.' : settled.result.badPattern ? 'The regular expression is not valid.' : 'No matching lines')}
        </li>}
        {!pending && settled?.result?.partial && <li className="palette-empty" role="status">{t('The search was limited to part of the folder.')}</li>}
      </ul>
    </Overlay>
  )
}

const GROUPS: readonly ShortcutGroup[] = ['Sessions and tabs', 'Panes', 'Chat', 'Window']

function capturedShortcut(event: globalThis.KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState('AltGraph') ||
      ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift', 'Dead', 'Process', 'Unidentified'].includes(event.key)) return null
  const keys = pressedKeys(event)
  return { keys, shown: keysForPlatform(keys), id: matchAppShortcut(event) }
}

/** Every keyboard shortcut, by what it is for. */
export function ShortcutSheet(props: { choices?: ShortcutKeyChoices; onChoose: (choices: ShortcutKeyChoices) => void; onClearUnread: () => void; onClose: () => void }) {
  // The shortcut whose new keys are being typed, and what is wrong with the keys typed last.
  const [changing, setChanging] = useState<ShortcutId | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const choose = (id: ShortcutId, keys: string | null) => {
    const next = { ...props.choices }
    if (keys) next[id] = keys
    else delete next[id]
    props.onChoose(next)
    setChanging(null)
    setProblem(null)
  }
  const [query, setQuery] = useState('')
  const [byKey, setByKey] = useState(false)
  const [stroke, setStroke] = useState<ReturnType<typeof capturedShortcut>>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const search = query.normalize('NFKC').toLowerCase().trim()
  const matches = SHORTCUTS.map((shortcut) => {
    const keys = shortcutKeysNow(shortcut, props.choices)
    return { ...shortcut, keys, shown: keysForPlatform(keys), label: t(shortcut.label) }
  })
    .filter((shortcut) => byKey
      // The list writes the up arrow as "Up".
      ? !stroke || (stroke.id !== null && stroke.id === shortcut.id) || shortcut.keys.split(' / ').includes(stroke.keys === 'ArrowUp' ? 'Up' : stroke.keys)
      : shortcut.label.normalize('NFKC').toLowerCase().includes(search))
  const groups = GROUPS.map((group) => ({ group, rows: matches.filter((shortcut) => shortcut.group === group) }))
    .filter(({ rows }) => rows.length > 0)
  const searchLabel = byKey ? t('Press a shortcut') : t('Search keyboard shortcuts')
  return (
    <Overlay
      label={t('Keyboard shortcuts')}
      className="shortcut-sheet"
      onClose={props.onClose}
      onEscape={(event) => {
        if (changing) {
          setChanging(null)
          setProblem(null)
        } else if (byKey && document.activeElement === searchInput.current) setStroke(capturedShortcut(event))
        else props.onClose()
      }}
    >
      <div className="palette-head">
        <h1>{t('Keyboard shortcuts')}</h1>
        <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={props.onClose}>
          ×
        </button>
      </div>
      <div className="shortcut-search">
        <input
          ref={searchInput}
          type={byKey ? 'text' : 'search'}
          className="palette-input"
          autoFocus
          readOnly={byKey}
          data-shortcut-capture={byKey || undefined}
          value={byKey ? stroke?.shown ?? '' : query}
          aria-label={searchLabel}
          placeholder={searchLabel}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (!byKey || (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey)) return
            e.preventDefault()
            e.stopPropagation()
            const pressed = capturedShortcut(e.nativeEvent)
            if (pressed) setStroke(pressed)
          }}
        />
        <button type="button" className="mini" aria-pressed={byKey} onClick={() => {
          setByKey(!byKey)
          setStroke(null)
          searchInput.current?.focus()
        }}>
          {t('Search by keystroke')}
        </button>
      </div>
      {matches.length === 0 && <div className="palette-empty" role="status">{t('No keyboard shortcuts found')}</div>}
      <div className="shortcut-groups">
        {groups.map(({ group, rows }) => (
          <section key={group}>
            <h2>{t(group)}</h2>
            <dl>
              {rows.map((s) => (
                <div key={s.keys + ' ' + s.label} className="shortcut-row">
                  <dt>
                    {s.id === 'clearUnread' ? <button type="button" className="shortcut-action" onClick={props.onClearUnread}>{s.label}</button> : s.label}
                  </dt>
                  <dd>
                    {s.id && changing === s.id ? (
                      <input
                        className="shortcut-capture"
                        autoFocus
                        readOnly
                        data-shortcut-capture
                        value=""
                        aria-label={t('Press the new keys')}
                        placeholder={t('Press the new keys')}
                        onBlur={() => setChanging(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) return
                          e.preventDefault()
                          e.stopPropagation()
                          const pressed = capturedShortcut(e.nativeEvent)
                          if (!pressed || !s.id) return
                          const keys = normalizeKeyCombo(pressed.keys)
                          if (!keys) setProblem(isMac() ? t('Use Command or Option with another key.') : t('Use Ctrl or Alt with another key.'))
                          else {
                            const taken = shortcutKeysTakenBy(s.id, keys, props.choices)
                            if (taken) setProblem(t('{keys} is already used for "{what}".', { keys: keysForPlatform(keys), what: t(taken) }))
                            else choose(s.id, keys)
                          }
                        }}
                      />
                    ) : (
                      <kbd>{s.shown}</kbd>
                    )}
                    {s.id && changing !== s.id && (
                      <button type="button" className="mini shortcut-change" aria-label={t('Change keys for {what}', { what: s.label })} onClick={() => {
                        setChanging(s.id ?? null)
                        setProblem(null)
                      }}>
                        {t('Change')}
                      </button>
                    )}
                    {s.id && props.choices?.[s.id] && changing !== s.id && (
                      <button type="button" className="mini shortcut-change" onClick={() => choose(s.id as ShortcutId, null)}>{t('Reset')}</button>
                    )}
                    {!s.id && <span className="shortcut-fixed" title={t('These keys cannot be changed.')}>{t('Fixed')}</span>}
                    {s.id && changing === s.id && problem && <div className="shortcut-problem" role="status">{problem}</div>}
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

/** How many sessions a workbench holds, in words, as its row in the sidebar counts them. */
const sessionsHeld = (w: Workbench, state: AppState) => {
  const held = new Set(sessionsInLayout(w.layout))
  const n = state.sessions.filter((s) => held.has(s.id) && !s.draft).length
  return n === 1 ? t('1 session') : t('{n} sessions', { n })
}

/** Past conversations listed in the jump palette, at most. */
const PAST_IN_PALETTE = 8

/**
 * Finds a session and shows it. With nothing typed it lists the sessions most worth going
 * to, waiting on the user first; Ctrl+1 to Ctrl+6 go straight to those rows. Something typed also
 * finds the agents' past conversations (as the History tab lists them), to resume one: they are
 * read once something is typed, not each time the palette opens.
 */
export function JumpPalette(props: {
  state: AppState
  statusOf: (sessionId: string) => SessionStatus
  currentSessionId: string | null
  currentFolder?: string
  initialQuery?: string
  activityOnly?: boolean
  /** How many sessions wait for the person, and the way to answer them in turn. */
  turns?: number
  onYourTurn?: () => void
  pullRequestOf?: (session: Session) => { number: number; title?: string } | undefined
  openTabs?: readonly { id: string; paneId: string; title: string; detail: string }[]
  onOpenTab?: (paneId: string, id: string) => void
  onJump: (item: JumpItem) => void
  /** Bots' own workbenches, which are not listed, and those shown in another window. */
  botWorkbenches: ReadonlySet<string>
  elsewhere: ReadonlySet<string>
  onWorkbench: (id: string) => void
  onCreateWorktree: (folder: string, name: string) => void
  onOpenWorktree: (folder: string) => void
  /** The conversations sessions of the app hold (see conversationKey): those are found as sessions. */
  inApp: ReadonlySet<string>
  /** The names given to sessions, those archived among them, by the conversation each holds. */
  names: ReadonlyMap<string, string>
  onResume: (c: PastConversation) => void
  /** Looks for the words in the History tab, where the text of conversations is searched too. */
  onSearchPast: (query: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState(props.initialQuery ?? '')
  const [index, setIndex] = useState(0)
  const [showMore, setShowMore] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [selected, setSelected] = useState<readonly string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const projectMenu = useRef<HTMLDivElement>(null)
  const platform = window.oyakata.platform
  const [trees, setTrees] = useState<{ folder: string; result: WorktreeList | null }>()
  // A session may have opened a worktree by another path than git names it by (a link): they are compared by their real places.
  const workFolders = useMemo(() => [
    ...props.state.sessions.filter((s) => !s.draft && !s.archived).flatMap((s) => (s.worktree ? [s.cwd, s.worktree.path] : [s.cwd])).filter(Boolean),
    ...(trees?.result?.worktrees.map((tree) => tree.path) ?? []),
  ], [props.state.sessions, trees])
  const { same } = useSameProjects(props.state.sessions, workFolders)
  const placed = (folder: string) => knownPlace(folder) ?? folder
  const { projects, projectByCwd } = useMemo(() => {
    const projects = new Map<string, string>()
    const projectByCwd = new Map<string, string>()
    for (const session of props.state.sessions) {
      const folder = projectFolder(session)
      if (!folder) continue
      const key = listedProjectKey(folder, platform, same)
      projectByCwd.set(projectKey(session.cwd, platform), key)
      if (!session.draft && !session.archived) projects.set(key, same.get(projectKey(folder, platform))?.folder ?? folder)
    }
    return { projects, projectByCwd }
  }, [platform, props.state.sessions, same])
  // The list of recent sessions is fixed while the palette is open, so rows do not move under the cursor.
  const recent = useMemo(() => jumpItems(props.state, props.statusOf, '', props.currentSessionId, props.pullRequestOf), [])
  const typed = query.trim() !== ''
  const activity = !!props.activityOnly
  const searchWorktrees = typed && !activity && !/^#\d+$/.test(query.trim())
  useEffect(() => {
    const folder = props.currentFolder
    if (!searchWorktrees || !folder || trees?.folder === folder) return
    let live = true
    void window.oyakata.listWorktrees(folder).then(
      (result) => { if (live) setTrees({ folder, result }) },
      () => { if (live) setTrees({ folder, result: null }) },
    )
    return () => { live = false }
  }, [searchWorktrees, props.currentFolder, trees?.folder])
  const matchesProject = (key: string) => selected.length === 0 || selected.includes(key)
  const matchesSession = (item: JumpItem) => matchesProject(listedProjectKey(projectFolder(item.session), platform, same)) &&
    (!activity || (item.session.vendor !== 'shell' && (item.session.unread || item.status === 'needs-approval' || item.status === 'waiting' || item.status === 'working' || item.status === 'background')))
  const recentMatches = (activity ? jumpItems(props.state, props.statusOf, '', null, props.pullRequestOf) : recent).filter(matchesSession)
  const items = typed
    ? jumpItems(props.state, props.statusOf, query, props.currentSessionId, props.pullRequestOf).filter(matchesSession)
    : showMore ? recentMatches : recentMatches.slice(0, RECENT_JUMPS)
  const workbenches = searchWorktrees && !selected.length ? jumpWorkbenches(props.state, query, props.botWorkbenches).slice(0, RECENT_JUMPS) : []
  // The one in view is nowhere to go: found alone, it comes under the sessions.
  const workbenchesFirst = workbenches.some((w) => w.id !== props.state.activeWorkbenchId)
  const recentTrees: JumpItem[] = []
  if (!typed && !activity) {
    const seen = new Set<string>()
    const byActivity = (item: JumpItem) => item.session.lastActiveAt ?? item.session.createdAt
    for (const item of recentMatches.filter(({ session }) => session.worktree).sort((a, b) => byActivity(b) - byActivity(a))) {
      const key = projectKey(item.session.cwd, platform)
      if (seen.has(key)) continue
      seen.add(key)
      recentTrees.push(item)
      if (recentTrees.length === RECENT_JUMPS) break
    }
  }
  // The newest first, for an answer at once, then all there are: an old one is not less looked for.
  const [conversations, setConversations] = useState<{ conversations: PastConversation[]; more: boolean } | null>(null)
  useEffect(() => {
    if (!searchWorktrees || (conversations && !conversations.more)) return
    let live = true
    void window.oyakata.pastConversations(conversations ? HISTORY_MAX : HISTORY_STEP).then((l) => live && setConversations(conversations ? { ...l, more: false } : l))
    return () => {
      live = false
    }
  }, [searchWorktrees, conversations])
  const past = searchWorktrees ? withSessionNames(withFarConversations(conversations?.conversations ?? [], props.state.farConversations), props.names).filter((c) => {
    const cwd = projectKey(c.cwd, platform)
    return matchesProject(projectByCwd.get(cwd) ?? cwd) && !props.inApp.has(conversationKey(c.vendor, c.id)) && pastConversationMatches(c, query)
  }).slice(0, PAST_IN_PALETTE) : []
  const worktrees = trees?.folder === props.currentFolder ? trees?.result : undefined
  const name = worktreeNameFrom(query)
  const projectTrees = worktrees && matchesProject(listedProjectKey(worktrees.root, platform, same)) ? worktrees : null
  const represented = new Set<string>()
  const unknown = new Map<string, string>()
  if (typed && projectTrees) {
    const paths = new Set(projectTrees.worktrees.map((tree) => projectKey(placed(tree.path), platform)))
    for (const session of props.state.sessions) {
      if (session.draft || session.archived) continue
      if (session.worktree) {
        represented.add(projectKey(placed(session.worktree.path), platform))
        continue
      }
      const folder = placed(session.cwd)
      const cwd = projectKey(folder, platform)
      if (paths.has(cwd)) represented.add(cwd)
      else if (projectTrees.worktrees.some((tree) => isFolderIn(folder, placed(tree.path)))) unknown.set(cwd, folder)
    }
  }
  // A saved session without worktree metadata may be in a nested repository. Use Git to
  // identify its checkout, and keep the results when only the search text changes.
  const repo = typed ? projectTrees?.root : undefined
  const folders = JSON.stringify([...unknown.values()].sort())
  const [lookup, setLookup] = useState<{ repo: string; folders: string; paths: ReadonlySet<string> }>()
  useEffect(() => {
    if (!repo || folders === '[]') return
    let live = true
    const read = async () => {
      const paths = new Set<string>()
      for (const folder of JSON.parse(folders) as string[]) {
        const found = await window.oyakata.worktreeOf(folder).catch(() => null)
        if (!live) return
        if (found && projectKey(found.root, platform) === projectKey(repo, platform)) paths.add(projectKey(knownPlace(found.path) ?? found.path, platform))
      }
      setLookup({ repo, folders, paths })
    }
    void read()
    return () => { live = false }
  }, [repo, folders, platform])
  const resolved = lookup && lookup.repo === repo && lookup.folders === folders ? lookup.paths : undefined
  const worktreeResultsReady = (folders === '[]' || resolved !== undefined) && workFolders.every(placeAnswered)
  const needle = query.trim().normalize('NFC').toLowerCase()
  const openTabs = searchWorktrees && !selected.length ? (props.openTabs ?? []).filter((tab) =>
    [tab.title, tab.detail].some((value) => value.normalize('NFC').toLowerCase().includes(needle))).slice(0, RECENT_JUMPS) : []
  const existing = searchWorktrees && projectTrees && worktreeResultsReady ? projectTrees.worktrees.filter((tree) => {
    const path = projectKey(placed(tree.path), platform)
    return !represented.has(path) && !resolved?.has(path) &&
      [worktreeLabel(tree), tree.branch].some((part) => part.normalize('NFC').toLowerCase().includes(needle))
  }).slice(0, RECENT_JUMPS) : []
  const create = searchWorktrees && projectTrees && name && worktreeResultsReady &&
    !projectTrees.worktrees.some((tree) => worktreeLabel(tree).toLowerCase() === name.toLowerCase() || tree.branch.toLowerCase() === needle)
    ? { root: projectTrees.root, name }
    : undefined
  const firstItem = workbenchesFirst ? workbenches.length : 0
  const firstWorkbench = workbenchesFirst ? 0 : items.length
  // Recent worktrees are listed with nothing typed only, the other kinds with something typed only.
  const firstAfter = items.length + workbenches.length
  const firstTab = firstAfter + recentTrees.length + past.length
  const firstExisting = firstTab + openTabs.length
  // Only titles and the first and last words asked are looked at here: the rest is in History.
  // It stays under every other row, so Enter does what it did where there is one, and waits for the
  // worktrees to be read so as not to be chosen before the row that creates one is there.
  const searchPast = searchWorktrees && conversations?.more === false && !items.length && !workbenches.length && !past.length && !openTabs.length && !existing.length &&
    (!props.currentFolder || (trees?.folder === props.currentFolder && worktreeResultsReady))
  const createAt = firstExisting + existing.length
  const searchPastAt = createAt + Number(!!create)
  const count = searchPastAt + Number(searchPast)
  const at = Math.min(index, Math.max(0, count - 1))
  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    if (filterOpen) projectMenu.current?.querySelector<HTMLButtonElement>('.menu-item')?.focus()
  }, [filterOpen])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  const jump = (item: JumpItem | undefined) => {
    if (!item) return
    props.onClose()
    props.onJump(item)
  }
  const choose = (i: number) => {
    const item = items[i - firstItem]
    if (item) return jump(item)
    const workbench = workbenches[i - firstWorkbench]
    if (workbench) {
      props.onClose()
      props.onWorkbench(workbench.id)
      return
    }
    const afterSessions = i - firstAfter
    const tree = recentTrees[afterSessions]
    if (tree) return jump(tree)
    const c = past[afterSessions - recentTrees.length]
    if (c) {
      props.onClose()
      props.onResume(c)
      return
    }
    const tab = openTabs[i - firstTab]
    if (tab) {
      props.onClose()
      props.onOpenTab?.(tab.paneId, tab.id)
      return
    }
    const checkout = existing[i - firstExisting]
    if (searchPast && i === searchPastAt) {
      props.onClose()
      props.onSearchPast(query.trim())
    } else if (checkout) {
      props.onClose()
      props.onOpenWorktree(checkout.path)
    } else if (create && i === createAt) {
      props.onClose()
      props.onCreateWorktree(create.root, create.name)
    }
  }
  const closeFilter = () => {
    setFilterOpen(false)
    input.current?.focus()
  }
  const toggleProject = (key: string) => {
    setSelected((keys) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key])
    setIndex(0)
    setShowMore(false)
    closeFilter()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && projects.size > 0) {
      e.preventDefault()
      setFilterOpen(true)
    } else if (e.key === 'Enter' && commandKey(e) && !!props.turns && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      props.onYourTurn?.()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (count) setIndex((at + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      choose(at)
    } else if (!typed && commandKey(e) && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && /^[1-6]$/.test(e.key)) {
      e.preventDefault()
      jump(items[Number(e.key) - 1])
    }
  }
  const workbenchRows = workbenches.length > 0 && <>
    <li className="palette-section" role="presentation">{t('Workbenches')}</li>
    {workbenches.map((w, j) => {
      const i = firstWorkbench + j
      return (
        <li key={`workbench:${w.id}`} role="option" aria-selected={i === at} className={i === at ? 'on' : ''}
          onMouseMove={onPointerMoved(() => setIndex(i))} onMouseDown={(e) => { e.preventDefault(); choose(i) }}>
          <span className="palette-mark" aria-hidden><span className="wb-dot" data-color={w.color} /></span>
          <span className="palette-title">{w.name}</span>
          <span className="palette-meta">
            {[w.group, sessionsHeld(w, props.state), w.asleep && t('Sleeping')].filter(Boolean).join(' · ')}
          </span>
          {props.elsewhere.has(w.id) && <WindowIcon className="wb-elsewhere" label={t('In another window')} />}
        </li>
      )
    })}
  </>
  return (
    <Overlay label={t(activity ? 'Agent activity' : 'Jump to a session')} className="jump-palette" onClose={props.onClose} onEscape={filterOpen ? closeFilter : props.onClose}>
      <input
        className="palette-input"
        ref={input}
        autoFocus
        value={query}
        placeholder={t(activity ? 'Filter active and unread conversations' : 'Search workbenches by name, and sessions by title, agent, project, branch or pull request')}
        aria-label={t(activity ? 'Filter active and unread conversations' : 'Jump to a session')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {projects.size > 0 && (
        <div className="palette-project-filters">
          <button type="button" className="mini" ref={filterTrigger} aria-haspopup="menu" aria-expanded={filterOpen}
            onClick={() => filterOpen ? closeFilter() : setFilterOpen(true)}>
            {t('Projects')} <kbd>Tab</kbd>
          </button>
          {selected.map((key) => {
            const folder = projects.get(key) ?? key
            const name = folderName(folder)
            return <button type="button" className="mini" key={key} title={folder}
              aria-label={t('Remove {name} project filter', { name })}
              onClick={() => toggleProject(key)}>{name} <span aria-hidden="true">×</span></button>
          })}
        </div>
      )}
      {filterOpen && (
        <div className="palette-project-menu" role="menu" aria-label={t('Projects')} ref={projectMenu}
          onBlur={(e) => { if (e.relatedTarget !== filterTrigger.current && !e.currentTarget.contains(e.relatedTarget)) setFilterOpen(false) }}
          onKeyDown={(e) => menuKeys(e.nativeEvent)}>
          <MenuList>
            {[...projects].sort((a, b) => folderName(a[1]).localeCompare(folderName(b[1]))).map(([key, folder]) => (
              <MenuItem key={key} label={folderName(folder)} detail={folder} toggle checked={selected.includes(key)} onPick={() => toggleProject(key)} />
            ))}
          </MenuList>
        </div>
      )}
      {!typed && !activity && items.length > 0 && <p className="palette-section">{t('Recent sessions')}</p>}
      <ul className="palette-list" role="listbox" ref={list}>
        {workbenchesFirst && workbenchRows}
        {workbenchesFirst && items.length > 0 && <li className="palette-section" role="presentation">{t('Sessions')}</li>}
        {items.map((item, i) => (
          <li
            key={item.session.id}
            role="option"
            aria-selected={firstItem + i === at}
            className={firstItem + i === at ? 'on' : ''}
            onMouseMove={onPointerMoved(() => setIndex(firstItem + i))}
            onMouseDown={(e) => {
              e.preventDefault()
              jump(item)
            }}
          >
            <span className={`palette-mark ts-${shownStatusOf(item.session.id, item.status)}`} aria-hidden>
              {STATUS_ICON[shownStatusOf(item.session.id, item.status)]}
            </span>
            <span className="palette-title">{item.session.title}</span>
            <span className="palette-meta">
              {[
                activity && t(readsReconnecting(item.session.id) ? 'Reconnecting…' : STATUS_LABEL[shownStatusOf(item.session.id, item.status)]),
                activity && item.session.unread && t('Unread'),
                // Found by its pull request's title: the title says why the row is here.
                item.pullRequestNumber && (typed && !item.session.title.normalize('NFC').toLowerCase().includes(needle) &&
                  item.pullRequestTitle?.normalize('NFC').toLowerCase().includes(needle) ? `#${item.pullRequestNumber} ${item.pullRequestTitle}` : `#${item.pullRequestNumber}`),
                vendorById(item.session.vendor).label,
                folderName(projectFolder(item.session)),
                item.session.worktree?.branch,
                item.workbenchName,
              ].filter(Boolean).join(' · ')}
            </span>
            {!typed && i < RECENT_JUMPS && <kbd className="palette-digit">{keysForPlatform(`Ctrl+${i + 1}`)}</kbd>}
          </li>
        ))}
        {!workbenchesFirst && workbenchRows}
        {(count === 0 || searchPast) && <li className="palette-empty">{t(activity ? 'No matching agent activity' : 'No sessions found')}</li>}
        {recentTrees.length > 0 && <li className="palette-section" role="presentation">{t('Recent worktrees')}</li>}
        {recentTrees.map((item, j) => {
          const i = items.length + j
          return (
            <li key={`tree:${item.session.id}`} role="option" aria-selected={i === at} className={i === at ? 'on' : ''}
              onMouseMove={onPointerMoved(() => setIndex(i))} onMouseDown={(e) => { e.preventDefault(); jump(item) }}>
              <span className="palette-title">{item.session.worktree?.branch ?? folderName(item.session.cwd)}</span>
              <span className="palette-meta">{folderName(projectFolder(item.session))} · {item.session.title}</span>
            </li>
          )
        })}
        {past.length > 0 && (
          <li className="palette-section" role="presentation">
            {t('Past conversations')}
          </li>
        )}
        {past.map((c, j) => {
          const i = firstAfter + j
          return (
            <li
              key={c.file}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onMouseMove={onPointerMoved(() => setIndex(i))}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(i)
              }}
            >
              <span className="palette-mark" aria-hidden>
                <AgentMark vendor={c.vendor} size={13} />
              </span>
              <span className="palette-title">{c.title}</span>
              <span className="palette-meta">{[vendorById(c.vendor).label, folderName(c.cwd), c.branch].filter(Boolean).join(' · ')}</span>
            </li>
          )
        })}
        {openTabs.length > 0 && <li className="palette-section" role="presentation">{t('Open tabs')}</li>}
        {openTabs.map((tab, j) => {
          const i = firstTab + j
          return (
            <li key={tab.paneId + ':' + tab.id} role="option" aria-selected={i === at} className={i === at ? 'on' : ''}
              onMouseMove={onPointerMoved(() => setIndex(i))} onMouseDown={(e) => { e.preventDefault(); choose(i) }}>
              <span className="palette-title">{tab.title}</span>
              <span className="palette-meta">{tab.detail}</span>
            </li>
          )
        })}
        {existing.length > 0 && <li className="palette-section" role="presentation">{t('Existing worktrees')}</li>}
        {existing.map((tree, j) => {
          const i = firstExisting + j
          return (
            <li key={tree.path} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} title={tree.path}
              onMouseMove={onPointerMoved(() => setIndex(i))} onMouseDown={(e) => { e.preventDefault(); choose(i) }}>
              <span className="palette-title">{worktreeLabel(tree)}</span>
              <span className="palette-meta">{tree.branch || t('Detached HEAD')} · {tree.path}</span>
            </li>
          )
        })}
        {create && (
          <li
            role="option"
            aria-selected={at === createAt}
            className={at === createAt ? 'on' : ''}
            onMouseMove={onPointerMoved(() => setIndex(createAt))}
            onMouseDown={(e) => { e.preventDefault(); choose(createAt) }}
          >
            <span className="palette-mark" aria-hidden><PlusIcon /></span>
            <span className="palette-title">{t('Create worktree {name}', { name: create.name })}</span>
            <span className="palette-meta">{folderName(create.root)}</span>
          </li>
        )}
        {searchPast && (
          <li role="option" aria-selected={searchPastAt === at} className={searchPastAt === at ? 'on' : ''}
            onMouseMove={onPointerMoved(() => setIndex(searchPastAt))} onMouseDown={(e) => { e.preventDefault(); choose(searchPastAt) }}>
            <span className="palette-title">{t('Search past conversations')}</span>
          </li>
        )}
      </ul>
      {!typed && recentMatches.length > RECENT_JUMPS && (
        <button
          type="button"
          className="mini palette-more"
          aria-expanded={showMore}
          onClick={() => { setShowMore(!showMore); setIndex(0); input.current?.focus() }}
        >
          {t(showMore ? 'Show less' : 'Show more')}
        </button>
      )}
      {/* Under the rows: above them it would move them as it comes and goes. */}
      {!!props.turns && !typed && !activity && (
        <button type="button" className="mini palette-turn" onClick={() => props.onYourTurn?.()}>
          {t('Your turn')} <span className="turn-count">{props.turns}</span> <kbd>{keysForPlatform('Ctrl+Enter')}</kbd>
        </button>
      )}
    </Overlay>
  )
}
