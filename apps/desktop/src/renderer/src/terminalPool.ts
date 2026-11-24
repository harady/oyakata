// Slot-and-pool terminals.
//
// Every session gets exactly one xterm instance for its whole life. Panes do
// not own terminals: when a pane shows a session, the session's terminal host
// element is moved into the pane; when the pane goes away (for example on a
// workbench switch), the host is parked in a hidden pool. The process and the
// scrollback survive every re-arrangement.

import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { nextStatus, vendorById, type Session, type SessionStatus, type StatusEvent } from '@oyakata/core'

interface Entry {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  status: SessionStatus
  opened: boolean
}

type StatusListener = (sessionId: string, status: SessionStatus) => void

const entries = new Map<string, Entry>()
const statusListeners = new Set<StatusListener>()
let pool: HTMLDivElement | null = null
let wired = false

function poolElement(): HTMLDivElement {
  if (!pool) {
    pool = document.createElement('div')
    pool.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;visibility:hidden'
    document.body.appendChild(pool)
  }
  return pool
}

function wireIpc(): void {
  if (wired) return
  wired = true
  window.oyakata.onData((id, data) => entries.get(id)?.term.write(data))
  window.oyakata.onExit((id, code) => {
    const e = entries.get(id)
    if (!e) return
    e.term.write(`\r\n\x1b[90m[process exited with code ${code}]\x1b[0m\r\n`)
    apply(id, { kind: 'exited' })
  })
  window.oyakata.onAgentEvent((event) => apply(event.sessionId, { kind: 'hook', hook: event }))
}

function apply(id: string, event: StatusEvent): void {
  const e = entries.get(id)
  if (!e) return
  const next = nextStatus(e.status, event)
  if (next !== e.status) setStatus(id, next)
}

function setStatus(id: string, status: SessionStatus): void {
  const e = entries.get(id)
  if (!e) return
  e.status = status
  for (const l of statusListeners) l(id, status)
}

function ensure(session: Session): Entry {
  wireIpc()
  let e = entries.get(session.id)
  if (e) return e
  const term = new Terminal({
    fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 10000,
    theme: { background: '#ffffff', foreground: '#2b2622', cursor: '#c2703d', selectionBackground: '#f3d9c4' },
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  const host = document.createElement('div')
  host.className = 'term-host'
  poolElement().appendChild(host)
  term.onData((data) => {
    window.oyakata.write(session.id, data)
    // A lone Escape or Ctrl+C declines a prompt or interrupts the turn.
    if (data === '\x1b' || data === '\x03') apply(session.id, { kind: 'user-interrupt' })
  })
  term.onResize(({ cols, rows }) => window.oyakata.resize(session.id, cols, rows))
  e = { term, fit, host, status: 'not-started', opened: false }
  entries.set(session.id, e)
  return e
}

async function start(session: Session, e: Entry): Promise<void> {
  apply(session.id, { kind: 'spawned' })
  const res = await window.oyakata.spawn({
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    command: vendorById(session.vendor).command,
    cols: e.term.cols,
    rows: e.term.rows,
  })
  if (!res.ok) {
    e.term.write(`\x1b[31mCould not start: ${res.error}\x1b[0m\r\n`)
    apply(session.id, { kind: 'exited' })
  }
}

/** Shows a session's terminal inside a pane container, starting it on first show. */
export function attach(session: Session, container: HTMLElement): void {
  const e = ensure(session)
  container.appendChild(e.host)
  if (!e.opened) {
    e.term.open(e.host)
    e.opened = true
  }
  safeFit(e)
  if (e.status === 'not-started') void start(session, e)
}

/** Parks a session's terminal in the hidden pool. The process keeps running. */
export function detach(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e && e.host.parentElement !== poolElement()) poolElement().appendChild(e.host)
}

export function fitSession(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e) safeFit(e)
}

export function focusSession(sessionId: string): void {
  entries.get(sessionId)?.term.focus()
}

export function restart(session: Session): void {
  const e = ensure(session)
  window.oyakata.kill(session.id)
  e.term.reset()
  void start(session, e)
}

/** Stops the process and forgets the terminal. */
export function dispose(sessionId: string): void {
  const e = entries.get(sessionId)
  window.oyakata.kill(sessionId)
  if (!e) return
  e.term.dispose()
  e.host.remove()
  entries.delete(sessionId)
}

export function statusOf(sessionId: string): SessionStatus {
  return entries.get(sessionId)?.status ?? 'not-started'
}

export function onStatus(listener: StatusListener): () => void {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

function safeFit(e: Entry): void {
  if (!e.opened || e.host.parentElement === pool) return
  try {
    e.fit.fit()
  } catch {
    // Fitting fails while the element has no size; the next resize fixes it.
  }
}
