// The History tab of the right sidebar: the past conversations of Claude Code and Codex, from their
// own files (had in the app or out of it), to find one and resume it. The list is asked for when
// the tab is shown and when refreshed; nothing of it runs while the tab is not shown (see
// main/history.ts for how little of each file is read).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { folderName, pastConversationIn, pastConversationMatches, vendorById, type PastConversation, type PastTurn } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { t } from './i18n'
import { agoText } from './usage'

export type HistoryScope = 'workbench' | 'project' | 'all'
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
        .pastConversations(limit, fresh)
        .then((l) => n === asked.current && setList(l))
        .finally(() => n === asked.current && setLoading(false))
    },
    [limit],
  )
  useEffect(() => load(false), [load])
  const folders = scope === 'all' ? null : scope === 'project' ? (props.projectFolder ? [props.projectFolder] : []) : props.workbenchFolders
  const foldersKey = folders === null ? '*' : folders.join('\n')
  const shown = useMemo(
    () => (list?.conversations ?? []).filter((c) => pastConversationIn(c, folders) && pastConversationMatches(c, query)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, foldersKey, query],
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
      <ul className="history-list" aria-label={t('Past conversations')} aria-busy={loading}>
        {shown.map((c) => {
          const key = conversationKey(c.vendor, c.id)
          return (
            <HistoryRow
              key={c.file}
              c={c}
              now={now}
              open={open === c.file}
              inApp={props.inApp.has(key)}
              onToggle={() => setOpen(open === c.file ? null : c.file)}
              onResume={() => props.onResume(c)}
            />
          )
        })}
      </ul>
      {list === null ? (
        <p className="changes-none">{t('Reading past conversations…')}</p>
      ) : (
        shown.length === 0 && (
          <p className="changes-none">
            {scope === 'project' && !props.projectFolder && !query.trim()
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

function HistoryRow(props: { c: PastConversation; now: number; open: boolean; inApp: boolean; onToggle: () => void; onResume: () => void }) {
  const { c } = props
  const meta = [folderName(c.cwd), c.branch].filter(Boolean).join(' · ')
  return (
    <li className={`history-row${props.open ? ' open' : ''}`}>
      <button type="button" className="history-head" aria-expanded={props.open} onClick={props.onToggle} onDoubleClick={props.onResume}>
        <AgentMark vendor={c.vendor} size={14} />
        <span className="history-title">{c.title}</span>
        <span className="history-when">{agoText(c.updatedAt, props.now)}</span>
        <span className="history-meta">
          {meta}
          {props.inApp && <span className="history-in-app">{t('In the app')}</span>}
        </span>
      </button>
      {props.open && <HistoryDetails c={c} inApp={props.inApp} onResume={props.onResume} />}
    </li>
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
