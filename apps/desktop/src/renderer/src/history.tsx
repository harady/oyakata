// The History tab of the right sidebar: the past conversations of Claude Code and Codex, from their
// own files (had in the app or out of it), to find one and resume it. The list is asked for when
// the tab is shown and when refreshed; nothing of it runs while the tab is not shown (see
// main/history.ts for how little of each file is read).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { folderName, HISTORY_VENDORS, pastConversationIn, pastConversationMatches, planLaunch, vendorById, type HistoryVendor, type PastConversation, type PastTurn, type VendorId } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { ChipMenu, MenuItem, MenuList, menuKeys } from './agents'
import { t } from './i18n'
import { agoText } from './usage'

export type HistoryScope = 'workbench' | 'project' | 'all'
type HistorySort = 'updatedAt' | 'createdAt'
const SCOPE_KEY = 'oyakata.historyScope'
/** Start with roughly one screen of rows. Search and Show more use the larger batches. */
const HISTORY_FIRST_PAGE = 32
export const HISTORY_STEP = 250

function loadScope(): HistoryScope {
  try {
    const v = localStorage.getItem(SCOPE_KEY)
    return v === 'project' || v === 'all' ? v : 'workbench'
  } catch {
    return 'workbench'
  }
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
  onResume: (c: PastConversation) => void
  commandFor: (vendor: VendorId) => string
}) {
  const [scope, setScopeState] = useState<HistoryScope>(loadScope)
  const setScope = (s: HistoryScope) => {
    setScopeState(s)
    try {
      localStorage.setItem(SCOPE_KEY, s)
    } catch {
      // Only a convenience.
    }
  }
  const [query, setQuery] = useState('')
  const [vendors, setVendors] = useState<readonly HistoryVendor[]>(HISTORY_VENDORS)
  const [sort, setSort] = useState<HistorySort>('updatedAt')
  const [limit, setLimit] = useState(HISTORY_FIRST_PAGE)
  const [list, setList] = useState<{ conversations: PastConversation[]; more: boolean } | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const asked = useRef(0)
  const load = useCallback(
    (fresh: boolean) => {
      const n = ++asked.current
      setLoading(true)
      void window.oyakata
        .pastConversations(limit, fresh, vendors)
        .then((l) => n === asked.current && setList(l))
        .finally(() => n === asked.current && setLoading(false))
    },
    [limit, vendors],
  )
  useEffect(() => load(false), [load])
  const folders = scope === 'all' ? null : scope === 'project' ? (props.projectFolder ? [props.projectFolder] : []) : props.workbenchFolders
  const foldersKey = folders === null ? '*' : folders.join('\n')
  const shown = useMemo(
    () => (list?.conversations ?? [])
      .filter((c) => vendors.includes(c.vendor) && pastConversationIn(c, folders) && pastConversationMatches(c, query))
      .sort((a, b) => b[sort] - a[sort]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, foldersKey, query, sort, vendors],
  )
  const now = Date.now()
  return (
    <div className="history">
      <div className="history-bar">
        <input
          className="history-search"
          type="search"
          value={query}
          placeholder={t('Search conversations')}
          aria-label={t('Search conversations')}
          spellCheck={false}
          onChange={(e) => {
            const value = e.target.value
            setQuery(value)
            if (value.trim()) setLimit((n) => Math.max(n, HISTORY_STEP))
          }}
        />
        <ChipMenu className="mini history-options" label="⋯" title={t('History options')} ariaLabel={t('History options')} below>
          {(close) => (
            <MenuList>
              <p className="menu-heading">{t('Sort by')}</p>
              <MenuItem label={t('Last updated')} checked={sort === 'updatedAt'} onPick={() => { setSort('updatedAt'); close() }} />
              <MenuItem label={t('Creation date')} checked={sort === 'createdAt'} onPick={() => { setSort('createdAt'); close() }} />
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
      {sort === 'createdAt' && list?.more && <p className="history-sort-note">{t('Sorted by creation date within the conversations loaded so far.')}</p>}
      <ul className="history-list" aria-label={t('Past conversations')} aria-busy={loading}>
        {shown.map((c) => {
          const key = conversationKey(c.vendor, c.id)
          return (
            <HistoryRow
              key={c.file}
              c={c}
              now={now}
              time={c[sort]}
              open={open === c.file}
              inApp={props.inApp.has(key)}
              onToggle={() => setOpen(open === c.file ? null : c.file)}
              onResume={() => props.onResume(c)}
              commandFor={props.commandFor}
            />
          )
        })}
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
              : list.more
                ? t('No matching conversations in the history loaded so far.')
                : query.trim() ? t('No conversations found.') : t('No past conversations here.')}
          </p>
        )
      )}
      {list?.more && (
        <button className="history-more" onClick={() => setLimit((n) => n < HISTORY_STEP ? HISTORY_STEP : n + HISTORY_STEP)}>
          {t('Show more')}
        </button>
      )}
    </div>
  )
}

function HistoryRow(props: {
  c: PastConversation; now: number; time: number; open: boolean; inApp: boolean
  onToggle: () => void; onResume: () => void; commandFor: (vendor: VendorId) => string
}) {
  const { c } = props
  const row = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const close = useCallback((restoreFocus: boolean) => {
    setAt(null)
    if (restoreFocus) row.current?.focus()
  }, [])
  const meta = [folderName(c.cwd), c.branch].filter(Boolean).join(' · ')
  return (
    <li className={`history-row${props.open ? ' open' : ''}`}>
      <button
        ref={row}
        type="button"
        className="history-head"
        aria-expanded={props.open}
        onClick={props.onToggle}
        onDoubleClick={props.onResume}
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
        <span className="history-when">{agoText(props.time, props.now)}</span>
        <span className="history-meta">
          {meta}
          {props.inApp && <span className="history-in-app">{t('In the app')}</span>}
        </span>
      </button>
      {props.open && <HistoryDetails c={c} inApp={props.inApp} onResume={props.onResume} />}
      {at && <HistoryCopyMenu conversation={c} at={at} command={props.commandFor(c.vendor)} close={close} />}
    </li>
  )
}

function HistoryCopyMenu(props: {
  conversation: PastConversation; at: { x: number; y: number }; command: string; close: (restoreFocus: boolean) => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const { close, conversation: c } = props
  useEffect(() => {
    menu.current?.querySelector('button')?.focus()
    const dismiss = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node)) close(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      close(true)
    }
    window.addEventListener('mousedown', dismiss, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('mousedown', dismiss, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [close])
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
      style={{ left: Math.min(props.at.x, window.innerWidth - 248), top: Math.min(props.at.y, window.innerHeight - 120) }}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {resume.resumed && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => copy(resume.command)}>{t('Copy resume command')}</button>
        )}
        <button type="button" className="menu-item" role="menuitem" onClick={() => copy(c.id)}>{t('Copy conversation ID')}</button>
        <button type="button" className="menu-item" role="menuitem" onClick={() => copy(c.file)}>{t('Copy transcript path')}</button>
      </MenuList>
    </div>,
    document.body,
  )
}

/** A conversation's details, read when it is opened: where it was had, what was asked first, and its latest turns. */
function HistoryDetails(props: { c: PastConversation; inApp: boolean; onResume: () => void }) {
  const { c } = props
  const [details, setDetails] = useState<{ firstPrompt: string; turns: PastTurn[]; folderThere: boolean } | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void window.oyakata.pastConversationDetails(c.file, c.vendor).then((d) => live && setDetails(d))
    return () => {
      live = false
    }
  }, [c.file, c.vendor])
  const agent = vendorById(c.vendor).label
  const gone = details?.folderThere === false
  return (
    <div className="history-details">
      <p className="history-folder" title={c.cwd}>
        {c.cwd}
      </p>
      {details === undefined ? (
        <p className="history-note">{t('Reading…')}</p>
      ) : details === null ? (
        <p className="history-note">{t('The conversation could not be read.')}</p>
      ) : (
        <>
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
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      className="mini history-copy"
      onClick={() => {
        window.oyakata.copyText(props.text)
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? t('Copied') : t('Copy')}
    </button>
  )
}
