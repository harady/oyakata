import { useSyncExternalStore } from 'react'
import { shownStatus, type SessionStatus, type ShownStatus, type TurnEnd } from '@oyakata/core'
import { createListeners } from './listeners'
import { entries, knownVendorSessions } from './terminalState'
import type { StatusListener } from './terminalTypes'
import { mergeInfo } from './terminalStores'

export const statusListeners = new Set<StatusListener>()

/**
 * When to read a Codex conversation's record again, after a turn ended, while it does not have the turn
 * yet: Codex can say a turn ended before the record has it (the first turn of a conversation most of
 * all, on another machine too). A few times, then no more until the next turn ends.
 */
export const CODEX_INFO_AGAIN_MS = [1_000, 3_000, 8_000]
/** Each session's latest reading, so that a reading started for an earlier turn stops. */
const codexInfoReading = new Map<string, number>()
let codexInfoReadings = 0

/** A Codex turn ended: its conversation file has the turn's model, effort, permissions and tokens. */
function readCodexInfo(id: string): void {
  const reading = ++codexInfoReadings
  codexInfoReading.set(id, reading)
  // Over: nothing of it is kept (a later reading has its own).
  const done = (): void => {
    if (codexInfoReading.get(id) === reading) codexInfoReading.delete(id)
  }
  const read = (tries: number): void => {
    const again = (): void => {
      const wait = CODEX_INFO_AGAIN_MS[tries]
      if (wait === undefined) return done()
      setTimeout(() => {
        if (codexInfoReading.get(id) !== reading) return
        if (entries.has(id)) read(tries + 1)
        else done()
      }, wait)
    }
    // Its conversation may not be known yet either, as it starts.
    const vendorSessionId = knownVendorSessions().find((k) => k.sessionId === id)?.vendorSessionId
    if (!vendorSessionId) return again()
    void window.oyakata.readCodexInfo(vendorSessionId).then((info) => {
      if (codexInfoReading.get(id) !== reading) return
      if (!entries.has(id) || entries.get(id)?.agentEnded) return done()
      if (info) mergeInfo(id, info)
      if (info?.model) done()
      else again()
    }, again)
  }
  read(0)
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

/** What is to be said of each session's last turn beside that it is over, as the main process tells it. */
let turnEnds: ReadonlyMap<string, TurnEnd> = new Map()
const endListeners = createListeners()

/** When the limits that ended them reset (ms), as far as the agents' hooks say. */
const limitResets = new Map<string, number>()

export function noteTurnEnd(id: string, end: TurnEnd | undefined, resetsAt?: number): void {
  if (turnEnds.get(id) === end && limitResets.get(id) === resetsAt) return
  if (resetsAt) limitResets.set(id, resetsAt)
  else limitResets.delete(id)
  const next = new Map(turnEnds)
  if (end) next.set(id, end)
  else next.delete(id)
  turnEnds = next
  endListeners.tell()
}

/** A session's status as the lists show it: `status` as they have it, and how its last turn ended. */
export const shownStatusOf = (id: string, status: SessionStatus): ShownStatus => shownStatus(status, turnEnds.get(id))

export function useShownStatus(id: string | undefined, status: SessionStatus): ShownStatus {
  return useSyncExternalStore(endListeners.subscribe, () => (id ? shownStatusOf(id, status) : status))
}

/** For how many minutes each agent at work has not moved, once that is long (see main/quietSessions.ts). */
let quiet: ReadonlyMap<string, number> = new Map()
const quietListeners = createListeners()

export function noteQuiet(list: readonly [string, number][]): void {
  quiet = new Map(list)
  quietListeners.tell()
}

export const useQuietMinutes = (id: string | undefined): number | undefined => useSyncExternalStore(quietListeners.subscribe, () => (id ? quiet.get(id) : undefined))

export const limitResetOf = (id: string): number | undefined => limitResets.get(id)

/** Those of every session, for what counts several together. */
export const useTurnEnds = (): ReadonlyMap<string, TurnEnd> => useSyncExternalStore(endListeners.subscribe, () => turnEnds)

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
