import { useCallback, useEffect, useRef, useState } from 'react'
import {
  activeWorkbench,
  addSession,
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
  vendorById,
  VENDORS,
  workbenchesShowing,
  type AppState,
  type Session,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import * as terminals from './terminalPool'

const STATUS_LABEL: Record<SessionStatus, string> = {
  'not-started': 'Not started',
  running: 'Running',
  exited: 'Exited',
}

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

  if (!state) return <div className="loading">Loading…</div>

  const wb = activeWorkbench(state)
  const sessionsById = new Map(state.sessions.map((s) => [s.id, s]))
  const paneIndex = Math.min(focusedPane, wb.layout.panes.length - 1)

  return (
    <div className="app">
      <TopBar state={state} update={update} onSwitch={() => setFocusedPane(0)} />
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
            />
          ))}
        </main>
      </div>
    </div>
  )
}

function TopBar(props: { state: AppState; update: (fn: (s: AppState) => AppState) => void; onSwitch: () => void }) {
  const { state, update } = props
  const [editing, setEditing] = useState<string | null>(null)
  const wb = activeWorkbench(state)

  return (
    <header className="topbar">
      <span className="brand">Oyakata</span>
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
                  <span className={`status st-${status}`}>{STATUS_LABEL[status]}</span>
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

function Pane(props: {
  session: Session | null
  status: SessionStatus
  focused: boolean
  onFocus: () => void
  onClear: () => void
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
            <span className={`status st-${props.status}`}>{STATUS_LABEL[props.status]}</span>
            {props.status === 'exited' && (
              <button className="mini" onClick={() => terminals.restart(session)}>
                Restart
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
