// The History tab of the right sidebar: the past conversations of Claude Code and Codex, from their
// own files (had in the app or out of it), to find one and resume it. The list is asked for when
// the tab is shown and when refreshed; nothing of it runs while the tab is not shown (see
// main/history.ts for how little of each file is read).

import { type CSSProperties, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { folderName, HISTORY_VENDORS, isFarConversation, nestPastConversations, pastConversationIn, pastConversationMatches, parsePlace, pastHasRecord, planLaunch, vendorById, withFarConversations, withSessionNames, type FarConversation, type HistoryVendor, type PastConversation, type PastConversationDetails, type PastTranscript, type VendorId } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { ChipMenu, MenuItem, MenuList, menuKeys } from './agents'
import { t } from './i18n'
import { BODY_SEARCH_SECONDS, HISTORY_MAX, type HistoryFind, type HistoryMatch } from '../../shared/api'
import { agoText } from './usage'
import { useForAWhile } from './forAWhile'
import { loadItem, saveItem } from './storage'
import { useInWindow, useMenuDismiss } from './popup'

export type HistoryDestination = 'terminal' | HistoryFind
type Excerpt = { query: string; match: HistoryMatch }

export type HistoryScope = 'workbench' | 'project' | 'all'
type HistorySort = 'updatedAt' | 'createdAt'
type HistoryGroup = 'none' | 'folder'
const SCOPE_KEY = 'oyakata.historyScope'
/** Start with roughly one screen of rows. Show more adds the larger batch; a search answers from one, then looks in all there are. */
const HISTORY_FIRST_PAGE = 32
export const HISTORY_STEP = 250

function loadScope(): HistoryScope {
  const v = loadItem(SCOPE_KEY)
  return v === 'project' || v === 'all' ? v : 'workbench'
}

/** Words to look for, asked for from elsewhere before the History tab was there to take them. */
let wantedWords: string | null = null
const askListeners = new Set<() => void>()

/** Has the History tab look for `query` in all conversations, without changing the choice it keeps. */
export function askHistoryFor(query: string): void {
  wantedWords = query
  for (const listener of [...askListeners]) listener()
}

/** A conversation held by a session of the app, as the History tab keys it. */
export const conversationKey = (vendor: string, id: string) => `${vendor}:${id}`

/**
 * The past conversations, newest first: of the workbench shown (the repositories of its
 * sessions), of the project of the pane in use, or all. A search finds them by title, folder,
 * branch, and what was asked first and last. A row opens to its details, and resumes there.
 */
export function HistoryView(props: {
  /** The repositories (or folders) of the sessions in the workbench shown. */
  workbenchFolders: readonly string[]
  /** The repository (or folder) of the pane in use; null when it shows no session. */
  projectFolder: string | null
  /** The conversations sessions of the app hold (see conversationKey). */
  inApp: ReadonlySet<string>
  /** Those held by archived sessions of the app: resuming one brings it back. */
  archived: ReadonlySet<string>
  /** The names given to the sessions that hold them (see core's sessionNames). */
  names: ReadonlyMap<string, string>
  /** Those kept of other machines (see core's farConversations.ts): listed without asking the machines. */
  far?: readonly FarConversation[]
  /** The account a conversation was had with, by its name, when it is not the agent's usual one. */
  accountOf: (c: PastConversation) => string | undefined
  onForgetFar: (c: PastConversation) => void
  onResume: (c: PastConversation, view?: HistoryDestination) => void
  commandFor: (vendor: VendorId) => string
}) {
  const [scope, setScopeState] = useState<HistoryScope>(loadScope)
  const setScope = (s: HistoryScope) => {
    setScopeState(s)
    saveItem(SCOPE_KEY, s)
  }
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [vendors, setVendors] = useState<readonly HistoryVendor[]>(HISTORY_VENDORS)
  const [sort, setSort] = useState<HistorySort>('updatedAt')
  const [groupBy, setGroupBy] = useState<HistoryGroup>('none')
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(new Set())
  const [limit, setLimit] = useState(HISTORY_FIRST_PAGE)
  const [list, setList] = useState<{ conversations: PastConversation[]; more: boolean; there?: string[] } | null>(null)
  const [loading, setLoading] = useState(false)
  // How long a list was last asked for and given. A search first gets one batch, for an answer at once,
  // then every conversation: one half a year old is found as the newest are. Without the search, the
  // list is again as long as Show more made it.
  const [given, setGiven] = useState(0)
  // How many of those a search found are listed: a letter may find thousands, and drawing them all stops the page.
  const [foundShown, setFoundShown] = useState(HISTORY_STEP)
  useEffect(() => {
    const take = () => {
      if (wantedWords === null) return
      setQuery(wantedWords)
      wantedWords = null
      setScopeState('all')
      setFoundShown(HISTORY_STEP)
      // After the dialog that asked has given the keyboard back.
      setTimeout(() => search.current?.focus())
    }
    take()
    askListeners.add(take)
    return () => void askListeners.delete(take)
  }, [])
  const typed = query.trim() !== ''
  const batch = Math.max(limit, HISTORY_STEP)
  const wanted = !typed ? limit : given >= HISTORY_MAX || (given >= batch && list?.more) ? HISTORY_MAX : batch
  const [open, setOpen] = useState<string | null>(null)
  const asked = useRef(0)
  /** Reads the list shown now again, whichever list an answer that comes late was asked with. */
  const readAgain = useRef(() => {})
  // Conversations whose text (not only the title) has the search word, from a search in the background.
  const [bodies, setBodies] = useState<{ word: string; snippets: ReadonlyMap<string, Excerpt>; complete: boolean; stopped?: 'matches' | 'time' } | null>(null)
  // The word whose text search is under way, to say so: a search of many records takes seconds.
  const [searching, setSearching] = useState<string | null>(null)
  useEffect(() => {
    const word = query.trim()
    if (word.length < 2) { setBodies(null); setSearching(null); return }
    let live = true
    const timer = setTimeout(() => {
      setSearching(word)
      void window.oyakata.searchPastConversations(word, vendors).then((r) => {
        if (!live) return
        setBodies({ word, snippets: new Map(r.matches.map((m) => [m.file, { query: word, match: m }])), complete: r.complete, ...(r.stopped ? { stopped: r.stopped } : {}) })
        setSearching(null)
      })
    }, 400)
    return () => { live = false; clearTimeout(timer) }
  }, [query, vendors, list])
  const snippets = bodies && bodies.word === query.trim() ? bodies.snippets : null
  // What the text search could not do, said under the search: it stops after a while, and after enough found.
  const searchNote = searching === query.trim() || (snippets && list?.more) ? t('Searching the text of conversations…')
    : !snippets || !bodies ? null
    : bodies.stopped === 'time' ? t('Stopped searching the text after {seconds} seconds: older conversations may have it too.', { seconds: BODY_SEARCH_SECONDS })
    : bodies.stopped === 'matches' ? t('Many conversations have it in their text: showing the first {count} found.', { count: snippets.size })
    : null
  const load = useCallback(
    (fresh: boolean) => {
      const n = ++asked.current
      readAgain.current = () => void window.oyakata.pastConversations(wanted, false, vendors).then((l) => n === asked.current && setList(l))
      setLoading(true)
      void window.oyakata
        .pastConversations(wanted, fresh, vendors)
        .then((l) => {
          if (n !== asked.current) return
          setList(l)
          setGiven(wanted)
        })
        .finally(() => n === asked.current && setLoading(false))
        // Then the agents that are asked for theirs, and the machines connected, whose answers take a moment longer.
        .then(() => {
          for (const answer of [window.oyakata.askPastConversations(vendors, fresh), window.oyakata.askPastConversationsThere(fresh)]) {
            void answer.then((changed) => changed && readAgain.current())
          }
        })
    },
    [wanted, vendors],
  )
  useEffect(() => load(false), [load])
  const folders = scope === 'all' ? null : scope === 'project' ? (props.projectFolder ? [props.projectFolder] : []) : props.workbenchFolders
  const foldersKey = folders === null ? '*' : folders.join('\n')
  const namesKey = [...props.names].join('\n')
  // Without a search, no more than Show more asked for: the longer list a search had goes at once.
  const more = !!list && (list.more || (!typed && list.conversations.length > limit))
  const matching = useMemo(
    () => (list ? withSessionNames(withFarConversations(typed ? list.conversations : list.conversations.slice(0, limit), props.far), props.names) : [])
      .filter((c) => vendors.includes(c.vendor) && pastConversationIn(c, folders) && (pastConversationMatches(c, query) || snippets?.has(c.file) === true))
      .sort((a, b) => b[sort] - a[sort]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, limit, typed, props.far, namesKey, foldersKey, query, sort, vendors, snippets],
  )
  // Those a machine lists come from their records there: taken off the list, they would be back at once.
  const listed = useMemo(() => new Set(list?.there), [list])
  const shown = useMemo(() => (typed ? matching.slice(0, foundShown) : matching), [matching, typed, foundShown])
  const now = Date.now()
  // Runs of scheduled tasks are one group of rows (a row a task), unless a search is looking for them.
  const grouped = query.trim() === ''
  const people = nestPastConversations(grouped ? shown.filter((c) => !c.scheduledTask) : shown)
  const tasks = useMemo(() => {
    const byName = new Map<string, PastConversation[]>()
    if (grouped) for (const c of shown) if (c.scheduledTask) byName.set(c.scheduledTask, [...(byName.get(c.scheduledTask) ?? []), c])
    return [...byName].map(([name, runs]) => ({ name, runs, last: Math.max(...runs.map((r) => r.updatedAt)) })).sort((a, b) => b.last - a.last)
  }, [shown, grouped])
  // Grouped by folder, the rows of each folder sit under its name, the folder of the latest one first.
  const folderGroups = useMemo(() => {
    if (groupBy !== 'folder') return []
    const byFolder = new Map<string, PastConversation[]>()
    for (const c of grouped ? shown.filter((x) => !x.scheduledTask) : shown) byFolder.set(c.cwd, [...(byFolder.get(c.cwd) ?? []), c])
    return [...byFolder].map(([cwd, rows]) => ({ cwd, rows: nestPastConversations(rows) }))
  }, [shown, grouped, groupBy])
  const [tasksOpen, setTasksOpen] = useState(false)
  const [taskOpen, setTaskOpen] = useState<string | null>(null)
  // What a row does, by the latest render: the rows get the same functions each time, so that one
  // that shows the same is not drawn again (see HistoryRow).
  const latest = useRef({ load, onResume: props.onResume, onForgetFar: props.onForgetFar, commandFor: props.commandFor })
  latest.current = { load, onResume: props.onResume, onForgetFar: props.onForgetFar, commandFor: props.commandFor }
  const opening = useRef(0)
  const [acts] = useState<HistoryRowActs>(() => ({
    onToggle: (c) => setOpen((file) => file === c.file ? null : c.file),
    onResume: (c, view) => { opening.current++; latest.current.onResume(c, view) },
    onExcerpt: async (c, { query, match }) => {
      const request = ++opening.current
      const result = await window.oyakata.findInChat('history', c.vendor, c.id, query, match).catch(() => null)
      if (opening.current === request) latest.current.onResume(c, { query, itemId: result?.hits[0]?.id })
    },
    onForget: (c) => { setOpen(null); latest.current.onForgetFar(c) },
    onDeleted: () => { setOpen(null); latest.current.load(true) },
    commandFor: (vendor) => latest.current.commandFor(vendor),
  }))
  const row = (c: PastConversation, depth = 0) => (
    <HistoryRow
      key={c.file}
      c={c}
      depth={depth}
      when={agoText(c[sort], now)}
      snippet={pastConversationMatches(c, query) ? undefined : snippets?.get(c.file)}
      open={open === c.file}
      forgettable={isFarConversation(c) && !listed.has(c.file)}
      inApp={props.inApp.has(conversationKey(c.vendor, c.id))}
      archived={props.archived.has(conversationKey(c.vendor, c.id))}
      account={props.accountOf(c)}
      acts={acts}
    />
  )
  return (
    <div className="history">
      <div className="history-bar">
        <input
          className="history-search"
          ref={search}
          type="search"
          value={query}
          placeholder={t('Search conversations')}
          aria-label={t('Search conversations')}
          spellCheck={false}
          onChange={(e) => { setQuery(e.target.value); setFoundShown(HISTORY_STEP) }}
        />
        <ChipMenu className="mini history-options" label="⋯" title={t('History options')} ariaLabel={t('History options')} below>
          {(close) => (
            <MenuList>
              <p className="menu-heading">{t('Sort by')}</p>
              <MenuItem label={t('Last updated')} checked={sort === 'updatedAt'} onPick={() => { setSort('updatedAt'); close() }} />
              <MenuItem label={t('Creation date')} checked={sort === 'createdAt'} onPick={() => { setSort('createdAt'); close() }} />
              <p className="menu-heading">{t('Group by')}</p>
              <MenuItem label={t('None')} checked={groupBy === 'none'} onPick={() => { setGroupBy('none'); close() }} />
              <MenuItem label={t('Folder')} checked={groupBy === 'folder'} onPick={() => { setGroupBy('folder'); close() }} />
              <p className="menu-heading">{t('Agents')}</p>
              {HISTORY_VENDORS.map((vendor) => (
                <MenuItem
                  key={vendor}
                  label={vendorById(vendor).label}
                  toggle
                  checked={vendors.includes(vendor)}
                  onPick={() => setVendors((current) => current.includes(vendor) ? current.filter((v) => v !== vendor) : [...current, vendor])}
                />
              ))}
            </MenuList>
          )}
        </ChipMenu>
        <button className="mini history-refresh" aria-label={t('Refresh')} title={t('Refresh')} disabled={loading} onClick={() => load(true)}>
          ↻
        </button>
      </div>
      <div className="history-scope" role="radiogroup" aria-label={t('Conversations of')}>
        {(['workbench', 'project', 'all'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={scope === s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>
            {s === 'workbench' ? t('Workbench') : s === 'project' ? t('Project') : t('All')}
          </button>
        ))}
      </div>
      {sort === 'createdAt' && more && <p className="history-sort-note">{t('Sorted by creation date within the conversations loaded so far.')}</p>}
      {searchNote && <p className="history-sort-note history-search-note" role="status">{searchNote}</p>}
      <ul className="history-list" aria-label={t('Past conversations')} aria-busy={loading}>
        {tasks.length > 0 && (
          <li className="history-group">
            <button type="button" className="history-head history-group-head" aria-expanded={tasksOpen} onClick={() => setTasksOpen((v) => !v)}>
              <span aria-hidden>{tasksOpen ? '▾' : '▸'}</span>
              <span className="history-title">{t('Scheduled tasks')}</span>
              <span className="history-when">{tasks.length}</span>
            </button>
            {tasksOpen && (
              <ul className="history-list history-tasks">
                {tasks.map((task) => (
                  <li key={task.name} className="history-task">
                    <button type="button" className="history-head" aria-expanded={taskOpen === task.name} onClick={() => setTaskOpen(taskOpen === task.name ? null : task.name)}>
                      <span aria-hidden>{taskOpen === task.name ? '▾' : '▸'}</span>
                      <span className="history-title">{task.name}</span>
                      <span className="history-when">{agoText(task.last, now)}</span>
                      <span className="history-meta">{t('{n} runs', { n: task.runs.length })}</span>
                    </button>
                    {taskOpen === task.name && <ul className="history-list">{task.runs.map((run) => row(run))}</ul>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        )}
        {groupBy === 'folder'
          ? folderGroups.map(({ cwd, rows }) => (
              <li key={cwd} className="history-group">
                <button
                  type="button"
                  className="history-head history-group-head"
                  aria-expanded={!closedFolders.has(cwd)}
                  title={cwd}
                  onClick={() => setClosedFolders((s) => { const next = new Set(s); if (!next.delete(cwd)) next.add(cwd); return next })}
                >
                  <span aria-hidden>{closedFolders.has(cwd) ? '▸' : '▾'}</span>
                  <span className="history-title">{folderName(cwd)}</span>
                  <span className="history-when">{rows.length}</span>
                </button>
                {!closedFolders.has(cwd) && <ul className="history-list">{rows.map(({ c, depth }) => row(c, depth))}</ul>}
              </li>
            ))
          : people.map(({ c, depth }) => row(c, depth))}
      </ul>
      {list === null ? (
        <p className="changes-none">{t('Reading past conversations…')}</p>
      ) : (
        shown.length === 0 && (
          <p className="changes-none">
            {vendors.length === 0
              ? t('Select an agent in History options.')
              : scope === 'project' && !props.projectFolder && !query.trim()
              ? t('Open a session to see the conversations of its project.')
              : more
                ? typed ? t('Reading past conversations…') : t('No matching conversations in the history loaded so far.')
                : query.trim() ? t('No conversations found.') : t('No past conversations here.')}
          </p>
        )
      )}
      {/* Once the list and the text have been looked through: the range kept stays as it was chosen. */}
      {list !== null && shown.length === 0 && !more && scope !== 'all' && vendors.length > 0 && (query.trim().length < 2 || !!snippets) && (
        <button className="history-more" onClick={() => setScopeState('all')}>{t('Search all')}</button>
      )}
      {(typed ? matching.length > shown.length : more) && (
        <button className="history-more" onClick={() => typed ? setFoundShown((n) => n + HISTORY_STEP) : setLimit((n) => n < HISTORY_STEP ? HISTORY_STEP : n + HISTORY_STEP)}>
          {t('Show more')}
        </button>
      )}
    </div>
  )
}

interface HistoryRowActs {
  onToggle: (c: PastConversation) => void
  onExcerpt: (c: PastConversation, excerpt: Excerpt) => void
  onResume: (c: PastConversation, view?: HistoryDestination) => void
  /** Takes one of another machine off the list. */
  onForget: (c: PastConversation) => void
  onDeleted: () => void
  commandFor: (vendor: VendorId) => string
}

interface HistoryRowProps {
  c: PastConversation; depth: number; when: string; open: boolean; inApp: boolean; archived: boolean; forgettable: boolean; snippet?: Excerpt; account?: string; acts: HistoryRowActs
}

/** Whether a row shows the same: each list asked for has its conversations as new objects, most of them saying what they said. */
function sameRow(a: HistoryRowProps, b: HistoryRowProps): boolean {
  const same = <T extends object>(x: T, y: T, but?: keyof T) => {
    const keys = Object.keys(x) as (keyof T)[]
    return keys.length === Object.keys(y).length && keys.every((k) => k === but || Object.is(x[k], y[k]))
  }
  return same(a, b, 'c') && (a.c === b.c || same(a.c, b.c))
}

/** Drawn again only when it shows something else: a list may have thousands of rows. */
const HistoryRow = memo(function HistoryRow(props: HistoryRowProps) {
  const { c, acts } = props
  const row = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [readingTranscript, setReadingTranscript] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const close = useCallback((restoreFocus: boolean) => {
    setAt(null)
    if (restoreFocus) row.current?.focus()
  }, [])
  const far = isFarConversation(c)
  const excerpt = props.snippet
  const canFind = !far && (c.vendor === 'claude' || c.vendor === 'codex')
  const meta = [far && parsePlace(c.cwd)?.machine?.name, folderName(c.cwd), c.branch, props.account].filter(Boolean).join(' · ')
  return (
    <li className={`history-row${props.open ? ' open' : ''}${props.depth ? ' started-here' : ''}`} style={props.depth ? ({ '--depth': props.depth } as CSSProperties) : undefined}>
      <button
        ref={row}
        type="button"
        className="history-head"
        aria-expanded={props.open}
        onClick={() => acts.onToggle(c)}
        onDoubleClick={() => acts.onResume(c)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setAt({ x: e.clientX, y: e.clientY })
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
          e.preventDefault()
          const bounds = e.currentTarget.getBoundingClientRect()
          setAt({ x: bounds.left, y: bounds.bottom })
        }}
      >
        <AgentMark vendor={c.vendor} size={14} />
        <span className="history-title">{c.title}</span>
        <span className="history-when">{props.when}</span>
        <span className="history-meta">
          {meta}
          {props.inApp && <span className="history-in-app">{t('In the app')}</span>}
          {!props.inApp && props.archived && <span className="history-archived">{t('Archived')}</span>}
        </span>
        {excerpt && !canFind && <span className="history-snippet">{excerpt.match.snippet}</span>}
      </button>
      {excerpt && canFind && <span role="link" tabIndex={0} className="history-snippet" title={t('Find in chat')}
        onClick={() => acts.onExcerpt(c, excerpt)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); acts.onExcerpt(c, excerpt) }
        }}>{excerpt.match.snippet}</span>}
      {props.open && <HistoryDetails c={c} inApp={props.inApp} onResume={() => acts.onResume(c)} />}
      {at && <HistoryMenu conversation={c} at={at} command={acts.commandFor(c.vendor)} close={close}
        openTranscript={() => setReadingTranscript(true)} resumeInTerminal={props.inApp ? undefined : () => acts.onResume(c, 'terminal')}
        forget={props.forgettable ? () => acts.onForget(c) : undefined}
        deleteConversation={far || props.inApp || (c.vendor !== 'claude' && c.vendor !== 'codex') ? undefined : () => setDeleting(true)} trashes={c.vendor !== 'codex'} />}
      {deleting && <HistoryDeleteDialog conversation={c} onClose={(deleted) => {
        setDeleting(false)
        if (deleted) acts.onDeleted()
        else row.current?.focus()
      }} />}
      {readingTranscript && <HistoryTranscriptDialog conversation={c} onClose={() => {
        setReadingTranscript(false)
        row.current?.focus()
      }} />}
    </li>
  )
}, sameRow)

function HistoryMenu(props: {
  conversation: PastConversation; at: { x: number; y: number }; command: string; close: (restoreFocus: boolean) => void
  openTranscript: () => void; resumeInTerminal?: () => void; forget?: () => void; deleteConversation?: () => void; trashes?: boolean
}) {
  const menu = useRef<HTMLDivElement>(null)
  const { close, conversation: c } = props
  useEffect(() => {
    menu.current?.querySelector('button')?.focus()
  }, [close])
  // Esc puts the keyboard back where the menu was opened from; a click elsewhere leaves it there.
  const dismiss = useCallback((by: 'key' | 'click') => close(by === 'key'), [close])
  useMenuDismiss(menu, dismiss)
  const place = useInWindow(menu, props.at.x, props.at.y, 8)
  const resume = planLaunch(
    { id: '', vendor: c.vendor, vendorSessionId: c.id, cwd: c.cwd, title: c.title, createdAt: c.createdAt },
    '',
    { command: props.command, platform: window.oyakata.platform },
  )
  const copy = (value: string) => {
    window.oyakata.copyText(value)
    close(true)
  }
  return createPortal(
    <div
      ref={menu}
      className="options-menu tab-menu"
      role="menu"
      aria-label={t('Conversation actions')}
      style={{ ...place, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {resume.resumed && props.resumeInTerminal && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => { close(true); props.resumeInTerminal?.() }}>
            {t('Resume in terminal')}
          </button>
        )}
        {resume.resumed && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => copy(resume.command)}>{t('Copy resume command')}</button>
        )}
        <button type="button" className="menu-item" role="menuitem" onClick={() => copy(c.id)}>{t('Copy conversation ID')}</button>
        {pastHasRecord(c) && <>
        <button type="button" className="menu-item" role="menuitem" onClick={() => copy(c.file)}>{t('Copy transcript path')}</button>
        <button type="button" className="menu-item" role="menuitem" onClick={() => { close(false); props.openTranscript() }}>
          {t('Open transcript')}
        </button>
        <button type="button" className="menu-item" role="menuitem" onClick={() => {
          close(true)
          void window.oyakata.openFile(c.file, undefined, 'reveal').then((why) => { if (why) window.alert(t(why)) })
        }}>{t('Reveal transcript')}</button>
        </>}
        {props.forget && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => { close(false); props.forget?.() }}>{t('Remove from history')}</button>
        )}
        {props.deleteConversation && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => { close(false); props.deleteConversation?.() }}>
            {t(props.trashes ? 'Move conversation to Trash…' : 'Delete conversation permanently…')}
          </button>
        )}
      </MenuList>
    </div>,
    document.body,
  )
}

/** Asks before removing a conversation: Claude Code's goes to the Trash, Codex's is deleted by Codex for good. */
function HistoryDeleteDialog({ conversation, onClose }: { conversation: PastConversation; onClose: (deleted: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [state, setState] = useState<'asking' | 'deleting' | 'failed'>('asking')
  const trashes = conversation.vendor !== 'codex'
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = (deleted: boolean) => {
    dialog.current?.close()
    onClose(deleted)
  }
  const remove = async () => {
    setState('deleting')
    const deleted = await window.oyakata.deletePastConversation(conversation.file, conversation.vendor).catch(() => false)
    if (deleted) close(true)
    else setState('failed')
  }
  return <dialog ref={dialog} className="modal history-delete" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (state !== 'deleting') close(false) }}>
    <header className="modal-head"><h1 id={title}>{t(trashes ? 'Move this conversation to the Trash?' : 'Delete this conversation permanently?')}</h1></header>
    <p><strong>{conversation.title}</strong></p>
    <p>{t(trashes
      ? 'Its transcript is moved to the Trash. Put it back from there to resume the conversation.'
      : 'Codex deletes the conversation from this computer, and it can no longer be resumed. This cannot be undone.')}</p>
    {state === 'failed' && <p role="alert">{t(trashes ? 'Could not move the conversation to the Trash.' : 'Could not delete the conversation.')}</p>}
    <footer>
      <button type="button" disabled={state === 'deleting'} onClick={() => close(false)} autoFocus>{t('Cancel')}</button>
      <button type="button" className="primary" disabled={state === 'deleting'} onClick={() => void remove()}>{t(trashes ? 'Move to Trash' : 'Delete permanently')}</button>
    </footer>
  </dialog>
}

function HistoryTranscriptDialog({ conversation, onClose }: { conversation: PastConversation; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [result, setResult] = useState<PastTranscript | null>()
  useEffect(() => {
    let live = true
    dialog.current?.showModal()
    void window.oyakata.pastTranscript(conversation.file, conversation.vendor).then(
      (transcript) => { if (live) setResult(transcript) },
      () => { if (live) setResult(null) },
    )
    return () => { live = false }
  }, [conversation.file, conversation.vendor])
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  return <dialog ref={dialog} className="modal history-transcript" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="modal-head">
      <h1 id={title}>{t('Conversation transcript')}</h1>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} autoFocus onClick={close}>×</button>
    </header>
    {result ? <>
      {result.truncated && <p className="history-note">{t('Showing the latest part of this transcript.')}</p>}
      <pre tabIndex={0}>{result.text}</pre>
    </> : <p role="status" className="history-note">{t(result === null ? 'The conversation could not be read.' : 'Reading…')}</p>}
  </dialog>
}

/** A conversation's details, read when it is opened: where it was had, what was asked first, and its latest turns. */
function HistoryDetails(props: { c: PastConversation; inApp: boolean; onResume: () => void }) {
  const { c } = props
  const [details, setDetails] = useState<PastConversationDetails | null>()
  const recorded = pastHasRecord(c)
  useEffect(() => {
    if (!recorded) return
    let live = true
    void window.oyakata.pastConversationDetails(c.file, c.vendor).then((d) => live && setDetails(d))
    return () => {
      live = false
    }
  }, [c.file, c.vendor, recorded])
  const agent = vendorById(c.vendor).label
  const gone = details?.folderThere === false
  return (
    <div className="history-details">
      <p className="history-folder" title={c.cwd}>
        {c.cwd}
      </p>
      {!recorded ? (
        <p className="history-note">{isFarConversation(c)
          ? t('This conversation is on {machine}. Resume it to connect and read it.', { machine: parsePlace(c.cwd)?.machine?.name ?? '' })
          : t('{agent} keeps this conversation. Resume it to read it.', { agent })}</p>
      ) : details === undefined ? (
        <p className="history-note">{t('Reading…')}</p>
      ) : details === null ? (
        <p className="history-note">{t('The conversation could not be read.')}</p>
      ) : (
        <>
          {(details.model || details.messageCount !== undefined) && <p className="history-note">
            {[details.model && t('Model: {model}', { model: details.model }),
              details.messageCount !== undefined && t('{n} text messages', { n: details.messageCount })].filter(Boolean).join(' · ')}
          </p>}
          {details.firstPrompt && (
            <section>
              <h4>
                {t('First prompt')}
                <CopyButton text={details.firstPrompt} />
              </h4>
              <p className="history-text">{details.firstPrompt}</p>
            </section>
          )}
          {details.turns.length > 0 && (
            <section>
              <h4>{t('Latest')}</h4>
              {details.turns.map((turn, i) => (
                <p key={i} className={`history-turn ${turn.who}`}>
                  <b>{turn.who === 'user' ? t('You') : agent}</b>
                  {turn.text}
                </p>
              ))}
            </section>
          )}
        </>
      )}
      <div className="history-actions">
        <button type="button" className="primary" disabled={gone} onClick={props.onResume}>
          {props.inApp ? t('Show') : t('Resume')}
        </button>
        {gone && <span className="history-note">{t('Its folder is not there.')}</span>}
      </div>
    </div>
  )
}

function CopyButton(props: { text: string }) {
  const [copied, showCopied] = useForAWhile<true>(1500)
  return (
    <button
      type="button"
      className="mini history-copy"
      onClick={() => {
        window.oyakata.copyText(props.text)
        showCopied(true)
      }}
    >
      {copied ? t('Copied') : t('Copy')}
    </button>
  )
}
