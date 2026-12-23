import type { SessionStatus } from '@oyakata/core'
import { entries, knownVendorSessions } from './terminalState'
import type { StatusListener } from './terminalTypes'
import { mergeInfo } from './terminalStores'

export const statusListeners = new Set<StatusListener>()

/** A Codex turn ended: its conversation file has the turn's model, effort, permissions and tokens. */
function readCodexInfo(id: string): void {
  const vendorSessionId = knownVendorSessions().find((k) => k.sessionId === id)?.vendorSessionId
  if (!vendorSessionId) return
  void window.oyakata.readCodexInfo(vendorSessionId).then((info) => info && entries.has(id) && !entries.get(id)?.agentEnded && mergeInfo(id, info))
}

/**
 * A session that could not start: there is no process to keep its status. Said also of one that
 * already read as exited (a start tried again): it is no longer starting, and why may have changed.
 */
export function notStarted(id: string): void {
  setStatus(id, 'exited')
}

/**
 * The status of a session we have never taken up in this window, as the main process tells it.
 */
const drawnElsewhere = new Map<string, SessionStatus>()

export function setStatusElsewhere(id: string, status: SessionStatus): void {
  if (entries.has(id) || drawnElsewhere.get(id) === status) return
  drawnElsewhere.set(id, status)
  tellStatus(id, status)
}

export function setStatus(id: string, status: SessionStatus): void {
  const e = entries.get(id)
  if (!e) return
  if (status !== e.status) e.mailScreenReplayed = e.noInputBoxSince = e.noInputBoxTold = e.draftSince = e.draftTold = undefined
  if (e.vendor === 'codex' && ((status === 'needs-approval' && e.status !== status) ||
    (e.status === 'working' && (status === 'waiting' || status === 'quiet')))) readCodexInfo(id)
  e.status = status
  if (status !== 'not-started') e.starting = false
  e.changes++
  tellStatus(id, status)
}

/** Forgets a session's status drawn elsewhere; whether it had one. */
export function forgetDrawnElsewhere(id: string): boolean {
  return drawnElsewhere.delete(id)
}

/** Whether another window has told this one the session's status. */
export function drawnElsewhereHas(id: string): boolean {
  return drawnElsewhere.has(id)
}

/** Tells every listener a session's status. */
export function tellStatus(id: string, status: SessionStatus): void {
  for (const l of statusListeners) l(id, status)
}

export function statusOf(sessionId: string): SessionStatus {
  return entries.get(sessionId)?.status ?? drawnElsewhere.get(sessionId) ?? 'not-started'
}

export function onStatus(listener: StatusListener): () => void {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}
