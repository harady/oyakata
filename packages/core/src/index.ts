// Core model for Oyakata.
//
// The key design rule: a *session* owns its process and folder, while a
// *workbench* only owns a view (a name and a grid of pane slots that point at
// session IDs). Switching workbenches re-arranges views. It never restarts or
// stops a session, and one session may appear in several workbenches.

export type VendorId = 'claude' | 'codex' | 'grok' | 'antigravity' | 'shell'

export interface Vendor {
  id: VendorId
  label: string
  /** Command started in the session's folder. Empty means a plain shell. */
  command: string
}

export const VENDORS: readonly Vendor[] = [
  { id: 'claude', label: 'Claude Code', command: 'claude' },
  { id: 'codex', label: 'Codex', command: 'codex' },
  { id: 'grok', label: 'Grok Build', command: 'grok' },
  { id: 'antigravity', label: 'Antigravity', command: 'agy' },
  { id: 'shell', label: 'Shell', command: '' },
]

export function vendorById(id: VendorId): Vendor {
  return VENDORS.find((v) => v.id === id) ?? VENDORS[VENDORS.length - 1]!
}

export interface Session {
  id: string
  vendor: VendorId
  /** Absolute path of the folder the agent runs in. */
  cwd: string
  title: string
  createdAt: number
  /** The vendor's own conversation ID, used to resume after a restart. */
  vendorSessionId?: string
}

export * from './status.ts'
export * from './claudeHooks.ts'
export * from './codexHooks.ts'
export * from './grokHooks.ts'
export * from './resume.ts'
import { isValidVendorSessionId } from './resume.ts'

export interface GridLayout {
  cols: number
  rows: number
  /** One slot per pane, row-major. A slot holds a session ID or null. */
  panes: (string | null)[]
}

export interface Workbench {
  id: string
  name: string
  layout: GridLayout
}

export interface AppState {
  version: 1
  sessions: Session[]
  workbenches: Workbench[]
  activeWorkbenchId: string
}

export const GRID_PRESETS: readonly { cols: number; rows: number }[] = [
  { cols: 1, rows: 1 },
  { cols: 2, rows: 1 },
  { cols: 2, rows: 2 },
  { cols: 3, rows: 2 },
  { cols: 4, rows: 2 },
]

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export function emptyLayout(cols = 2, rows = 1): GridLayout {
  return { cols, rows, panes: Array.from({ length: cols * rows }, () => null) }
}

export function createInitialState(): AppState {
  const wb: Workbench = { id: newId('wb'), name: 'Main', layout: emptyLayout() }
  return { version: 1, sessions: [], workbenches: [wb], activeWorkbenchId: wb.id }
}

export function activeWorkbench(state: AppState): Workbench {
  return state.workbenches.find((w) => w.id === state.activeWorkbenchId) ?? state.workbenches[0]!
}

function mapWorkbench(state: AppState, id: string, fn: (w: Workbench) => Workbench): AppState {
  return { ...state, workbenches: state.workbenches.map((w) => (w.id === id ? fn(w) : w)) }
}

export function addWorkbench(state: AppState, name: string): AppState {
  const wb: Workbench = { id: newId('wb'), name: name.trim() || 'Workbench', layout: emptyLayout() }
  return { ...state, workbenches: [...state.workbenches, wb], activeWorkbenchId: wb.id }
}

export function renameWorkbench(state: AppState, id: string, name: string): AppState {
  const trimmed = name.trim()
  if (!trimmed) return state
  return mapWorkbench(state, id, (w) => ({ ...w, name: trimmed }))
}

/** Removes a workbench. Its sessions keep running; they are only no longer shown there. */
export function removeWorkbench(state: AppState, id: string): AppState {
  if (state.workbenches.length <= 1) return state
  const workbenches = state.workbenches.filter((w) => w.id !== id)
  const activeWorkbenchId =
    state.activeWorkbenchId === id ? workbenches[0]!.id : state.activeWorkbenchId
  return { ...state, workbenches, activeWorkbenchId }
}

export function setActiveWorkbench(state: AppState, id: string): AppState {
  if (!state.workbenches.some((w) => w.id === id)) return state
  return { ...state, activeWorkbenchId: id }
}

/**
 * Changes the grid size. Sessions already placed keep their order; if the new
 * grid is smaller, the overflow is dropped from this view (the sessions keep running).
 */
export function resizeGrid(layout: GridLayout, cols: number, rows: number): GridLayout {
  const placed = layout.panes.filter((p): p is string => p !== null)
  const panes: (string | null)[] = Array.from({ length: cols * rows }, (_, i) => placed[i] ?? null)
  return { cols, rows, panes }
}

export function setGrid(state: AppState, workbenchId: string, cols: number, rows: number): AppState {
  return mapWorkbench(state, workbenchId, (w) => ({ ...w, layout: resizeGrid(w.layout, cols, rows) }))
}

/** Puts a session into a pane. A session appears at most once per workbench. */
export function assignPane(
  state: AppState,
  workbenchId: string,
  paneIndex: number,
  sessionId: string | null,
): AppState {
  return mapWorkbench(state, workbenchId, (w) => {
    if (paneIndex < 0 || paneIndex >= w.layout.panes.length) return w
    const panes = w.layout.panes.map((p) => (sessionId !== null && p === sessionId ? null : p))
    panes[paneIndex] = sessionId
    return { ...w, layout: { ...w.layout, panes } }
  })
}

/** Places a session in the first empty pane of a workbench, growing the grid if it is full. */
export function placeInFirstEmptyPane(state: AppState, workbenchId: string, sessionId: string): AppState {
  const wb = state.workbenches.find((w) => w.id === workbenchId)
  if (!wb) return state
  if (wb.layout.panes.includes(sessionId)) return state
  let index = wb.layout.panes.indexOf(null)
  let next = state
  if (index === -1) {
    const bigger = GRID_PRESETS.find((p) => p.cols * p.rows > wb.layout.panes.length)
    if (!bigger) return state
    next = setGrid(state, workbenchId, bigger.cols, bigger.rows)
    index = wb.layout.panes.length
  }
  return assignPane(next, workbenchId, index, sessionId)
}

export function addSession(
  state: AppState,
  input: { vendor: VendorId; cwd: string; title?: string },
): { state: AppState; session: Session } {
  const session: Session = {
    id: newId('s'),
    vendor: input.vendor,
    cwd: input.cwd,
    title: input.title?.trim() || defaultTitle(input.vendor, input.cwd),
    createdAt: Date.now(),
  }
  const withSession = { ...state, sessions: [...state.sessions, session] }
  return { state: placeInFirstEmptyPane(withSession, state.activeWorkbenchId, session.id), session }
}

export function renameSession(state: AppState, id: string, title: string): AppState {
  const trimmed = title.trim()
  if (!trimmed) return state
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, title: trimmed } : s)) }
}

/** Removes a session everywhere. The caller is responsible for stopping its process. */
export function removeSession(state: AppState, id: string): AppState {
  return {
    ...state,
    sessions: state.sessions.filter((s) => s.id !== id),
    workbenches: state.workbenches.map((w) => ({
      ...w,
      layout: { ...w.layout, panes: w.layout.panes.map((p) => (p === id ? null : p)) },
    })),
  }
}

/** Names of the workbenches that show a session. */
export function workbenchesShowing(state: AppState, sessionId: string): string[] {
  return state.workbenches.filter((w) => w.layout.panes.includes(sessionId)).map((w) => w.name)
}

export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function defaultTitle(vendor: VendorId, cwd: string): string {
  return `${vendorById(vendor).label} · ${folderName(cwd)}`
}

/** Validates state loaded from disk. Returns null if it is unusable. */
export function parseState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Partial<AppState>
  if (s.version !== 1 || !Array.isArray(s.sessions) || !Array.isArray(s.workbenches)) return null
  if (s.workbenches.length === 0) return null
  // A vendor ID ends up in a shell command; drop anything that is not a plain ID.
  const sessions = s.sessions.map((x) => {
    if (x.vendorSessionId === undefined || isValidVendorSessionId(x.vendorSessionId)) return x
    const { vendorSessionId: _dropped, ...rest } = x
    return rest
  })
  const ids = new Set(sessions.map((x) => x.id))
  const workbenches = s.workbenches.map((w) => ({
    ...w,
    layout: { ...w.layout, panes: w.layout.panes.map((p) => (p !== null && ids.has(p) ? p : null)) },
  }))
  const activeWorkbenchId = workbenches.some((w) => w.id === s.activeWorkbenchId)
    ? s.activeWorkbenchId!
    : workbenches[0]!.id
  return { version: 1, sessions, workbenches, activeWorkbenchId }
}
