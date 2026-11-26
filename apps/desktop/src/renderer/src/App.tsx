import { useCallback, useEffect, useRef, useState } from 'react'
import {
  activeWorkbench,
  addSession,
  attentionLabel,
  canResume,
  addWorkbench,
  assignPane,
  createInitialState,
  folderName,
  GRID_PRESETS,
  parseState,
  removeSession,
  removeWorkbench,
  renameWorkbench,
  setActiveWorkbench,
  setGrid,
  setVendorSessionId,
  STATUS_LABEL,
  STATUS_SHORT_LABEL,
  vendorById,
  VENDORS,
  workbenchAttention,
  workbenchesShowing,
  type AppState,
  type Session,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import type { AppInfo, UpdateStatus } from '../../shared/api'
import * as terminals from './terminalPool'

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [statuses, setStatuses] = useState<Record<string, SessionStatus>>({})
  const [focusedPane, setFocusedPane] = useState(0)

  // Load once, then save every change (debounced).
  useEffect(() => {
    void window.oyakata.loadState().then((raw) => setState(parseState(raw) ?? createInitialState()))
  }, [])
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => void window.oyakata.saveState(state), 300)
    return () => clearTimeout(t)
  }, [state])
  useEffect(() => terminals.onStatus((id, s) => setStatuses((prev) => ({ ...prev, [id]: s }))), [])

  const update = useCallback((fn: (s: AppState) => AppState) => setState((s) => (s ? fn(s) : s)), [])

  // Remember each session's vendor conversation so the next launch resumes it.
  const stateRef = useRef<AppState | null>(null)
  stateRef.current = state
  useEffect(() => {
    terminals.setVendorSessionIdSource(() =>
      (stateRef.current?.sessions ?? []).flatMap((s) =>
        s.vendorSessionId ? [{ sessionId: s.id, vendorSessionId: s.vendorSessionId }] : [],
      ),
    )
    return terminals.onVendorSession((id, vendorSessionId) => update((s) => setVendorSessionId(s, id, vendorSessionId)))
  }, [update])

  if (!state) return <div className="loading">Loading…</div>

  const wb = activeWorkbench(state)
  const sessionsById = new Map(state.sessions.map((s) => [s.id, s]))
  const paneIndex = Math.min(focusedPane, wb.layout.panes.length - 1)

  return (
    <div className="app">
      <TopBar
        state={state}
        statusOf={(id) => statuses[id] ?? terminals.statusOf(id)}
        update={update}
        onSwitch={() => setFocusedPane(0)}
      />
      <div className="body">
        <Sidebar
          state={state}
          statuses={statuses}
          onCreate={(input) => update((s) => addSession(s, input).state)}
          onShow={(id) => update((s) => assignPane(s, wb.id, paneIndex, id))}
          onRemove={(id) => {
            terminals.dispose(id)
            update((s) => removeSession(s, id))
          }}
        />
        <main
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${wb.layout.cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${wb.layout.rows}, minmax(0, 1fr))`,
          }}
        >
          {wb.layout.panes.map((sessionId, i) => (
            <Pane
              // Keying by workbench keeps pane identity stable within a workbench.
              key={`${wb.id}:${i}`}
              session={sessionId ? (sessionsById.get(sessionId) ?? null) : null}
              status={sessionId ? (statuses[sessionId] ?? terminals.statusOf(sessionId)) : 'not-started'}
              focused={i === paneIndex}
              onFocus={() => setFocusedPane(i)}
              onClear={() => update((s) => assignPane(s, wb.id, i, null))}
              onStartFresh={(session) => {
                update((s) => setVendorSessionId(s, session.id, null))
                terminals.restart(session, { fresh: true })
              }}
            />
          ))}
        </main>
      </div>
    </div>
  )
}

/** The app name, a mark on development builds, and a prompt when an update is ready. */
function Brand() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [update, setUpdate] = useState<UpdateStatus>({ kind: 'none' })
  useEffect(() => {
    void window.oyakata.appInfo().then(setInfo)
    void window.oyakata.updateStatus().then(setUpdate)
    return window.oyakata.onUpdateStatus(setUpdate)
  }, [])
  return (
    <>
      <span className="brand" title={info ? `Version ${info.version}` : undefined}>
        Oyakata
      </span>
      {info?.isDevBuild && (
        <span className="dev-mark" title="Running from source. Its data is kept apart from the installed app.">
          Dev
        </span>
      )}
      {update.kind === 'ready' && (
        <button
          className="update-ready"
          title="Sessions resume after the restart. Otherwise the update is installed when you quit."
          onClick={() => window.oyakata.restartToUpdate()}
        >
          Update {update.version} ready · Restart
        </button>
      )}
    </>
  )
}

function TopBar(props: {
  state: AppState
  statusOf: (sessionId: string) => SessionStatus
  update: (fn: (s: AppState) => AppState) => void
  onSwitch: () => void
}) {
  const { state, update } = props
  const [editing, setEditing] = useState<string | null>(null)
  const wb = activeWorkbench(state)

  return (
    <header className="topbar">
      <Brand />
      <nav className="workbenches" aria-label="Workbenches">
        {state.workbenches.map((w) =>
          editing === w.id ? (
            <input
              key={w.id}
              className="wb-edit"
              autoFocus
              defaultValue={w.name}
              onBlur={(e) => {
                update((s) => renameWorkbench(s, w.id, e.currentTarget.value))
                setEditing(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setEditing(null)
              }}
            />
          ) : (
            <button
              key={w.id}
              className={`wb ${w.id === state.activeWorkbenchId ? 'on' : ''}`}
              title="Double-click to rename"
              onClick={() => {
                update((s) => setActiveWorkbench(s, w.id))
                props.onSwitch()
              }}
              onDoubleClick={() => setEditing(w.id)}
            >
              {w.name}
              <AttentionBadge summary={workbenchAttention(w, props.statusOf)} />
              {state.workbenches.length > 1 && w.id === state.activeWorkbenchId && (
                <span
                  className="wb-x"
                  role="button"
                  aria-label={`Remove workbench ${w.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (confirm(`Remove the workbench "${w.name}"? Its sessions keep running.`)) {
                      update((s) => removeWorkbench(s, w.id))
                    }
                  }}
                >
                  ×
                </span>
              )}
            </button>
          ),
        )}
        <button
          className="wb add"
          aria-label="New workbench"
          onClick={() => {
            update((s) => addWorkbench(s, `Workbench ${s.workbenches.length + 1}`))
            props.onSwitch()
          }}
        >
          ＋
        </button>
      </nav>
      <div className="layouts" aria-label="Layout">
        {GRID_PRESETS.map((p) => (
          <button
            key={`${p.cols}x${p.rows}`}
            className={`layout ${wb.layout.cols === p.cols && wb.layout.rows === p.rows ? 'on' : ''}`}
            onClick={() => update((s) => setGrid(s, wb.id, p.cols, p.rows))}
          >
            {p.cols}×{p.rows}
          </button>
        ))}
      </div>
    </header>
  )
}

function Sidebar(props: {
  state: AppState
  statuses: Record<string, SessionStatus>
  onCreate: (input: { vendor: VendorId; cwd: string; title?: string }) => void
  onShow: (id: string) => void
  onRemove: (id: string) => void
}) {
  const [creating, setCreating] = useState(false)
  const [vendor, setVendor] = useState<VendorId>('claude')
  const [cwd, setCwd] = useState('')
  const [title, setTitle] = useState('')

  return (
    <aside className="sidebar">
      {creating ? (
        <form
          className="new-session"
          onSubmit={(e) => {
            e.preventDefault()
            if (!cwd) return
            props.onCreate({ vendor, cwd, title })
            setCreating(false)
            setTitle('')
          }}
        >
          <label>
            Agent
            <select value={vendor} onChange={(e) => setVendor(e.target.value as VendorId)}>
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Folder
            <button type="button" className="pick" onClick={() => void window.oyakata.pickFolder().then((p) => p && setCwd(p))}>
              {cwd ? folderName(cwd) : 'Choose a folder…'}
            </button>
          </label>
          <label>
            Title <small>(optional)</small>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is this session for?" />
          </label>
          <div className="row">
            <button type="submit" className="primary" disabled={!cwd}>
              Start
            </button>
            <button type="button" onClick={() => setCreating(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button className="primary block" onClick={() => setCreating(true)}>
          ＋ New session
        </button>
      )}

      <h2>Sessions</h2>
      {props.state.sessions.length === 0 && <p className="hint">No sessions yet.</p>}
      <ul className="sessions">
        {props.state.sessions.map((s) => {
          const status = props.statuses[s.id] ?? terminals.statusOf(s.id)
          const shownIn = workbenchesShowing(props.state, s.id)
          return (
            <li key={s.id}>
              <button className="session" onClick={() => props.onShow(s.id)} title="Show in the focused pane">
                <span className="s-title">{s.title}</span>
                <span className="s-meta">
                  <StatusBadge status={status} />
                  <span className="vendor">{vendorById(s.vendor).label}</span>
                </span>
                <span className="s-shown">{shownIn.length ? `In: ${shownIn.join(', ')}` : 'Not in any workbench'}</span>
              </button>
              <button
                className="s-remove"
                aria-label={`Remove ${s.title}`}
                onClick={() => {
                  if (confirm(`Stop and remove "${s.title}"?`)) props.onRemove(s.id)
                }}
              >
                ×
              </button>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

const STATUS_ICON: Record<SessionStatus, string> = {
  'not-started': '○',
  running: '●',
  working: '◐',
  'needs-approval': '!',
  waiting: '✓',
  quiet: '…',
  exited: '■',
}

/** Status in words, color and a shape, so it never relies on color alone. */
function StatusBadge(props: { status: SessionStatus; short?: boolean }) {
  const label = (props.short ? STATUS_SHORT_LABEL : STATUS_LABEL)[props.status]
  return (
    <span className={`status st-${props.status}`} title={STATUS_LABEL[props.status]}>
      <span className="st-icon" aria-hidden="true">
        {STATUS_ICON[props.status]}
      </span>
      {label}
    </span>
  )
}

/** Count of sessions in a workbench that need the user. */
function AttentionBadge(props: { summary: { needsApproval: number; waiting: number } }) {
  const label = attentionLabel(props.summary)
  if (!label) return null
  const { needsApproval, waiting } = props.summary
  return (
    <span className={`wb-badge ${needsApproval ? 'approval' : 'waiting'}`} title={label} aria-label={label}>
      {needsApproval ? `! ${needsApproval}` : ''}
      {needsApproval && waiting ? ' · ' : ''}
      {waiting ? `✓ ${waiting}` : ''}
    </span>
  )
}

function Pane(props: {
  session: Session | null
  status: SessionStatus
  focused: boolean
  onFocus: () => void
  onClear: () => void
  onStartFresh: (session: Session) => void
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const { session } = props

  // Move the session's terminal into this pane while it is shown.
  useEffect(() => {
    const el = bodyRef.current
    if (!session || !el) return
    terminals.attach(session, el)
    const ro = new ResizeObserver(() => terminals.fitSession(session.id))
    ro.observe(el)
    return () => {
      ro.disconnect()
      terminals.detach(session.id)
    }
  }, [session])

  return (
    <section
      className={`pane ${props.focused ? 'focused' : ''}`}
      onMouseDown={() => {
        props.onFocus()
        if (session) terminals.focusSession(session.id)
      }}
    >
      {session ? (
        <>
          <header className="pane-head">
            <span className="vendor-tag">{vendorById(session.vendor).label}</span>
            <span className="p-title">{session.title}</span>
            <span className="p-folder" title={session.cwd}>
              {folderName(session.cwd)}
            </span>
            <StatusBadge status={props.status} short />
            {props.status === 'exited' && (
              <button
                className="mini"
                title={session.vendorSessionId ? 'Start again and resume the conversation' : 'Start again'}
                onClick={() => terminals.restart(session)}
              >
                Restart
              </button>
            )}
            {session.vendorSessionId && canResume(session.vendor) && ['running', 'waiting', 'exited'].includes(props.status) && (
              <button
                className="mini"
                title="Stop this conversation and start a new one in the same folder"
                onClick={() => {
                  if (confirm(`Start a new conversation in "${session.title}"? The current one will no longer be resumed here.`)) {
                    props.onStartFresh(session)
                  }
                }}
              >
                New conversation
              </button>
            )}
            <button className="mini" aria-label="Remove from this pane" onClick={props.onClear}>
              ×
            </button>
          </header>
          <div className="pane-body" ref={bodyRef} />
        </>
      ) : (
        <div className="pane-empty">
          {props.focused ? 'Pick a session in the sidebar, or start a new one.' : 'Click to focus this pane.'}
        </div>
      )}
    </section>
  )
}
