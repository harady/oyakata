// What a pane says when its agent's usage limit stopped it: which limit, when it resets, and, if
// the person chose it for this session, that the app goes on by itself at that time, or sooner once
// the usage read since shows room again. Off until chosen, and the choice is for the limit shown (a
// later limit asks again). It is saved with the session (see limitWait.ts in core). Only the window
// that looks after the session's terminal sends, so two windows do not both go on, and sessions
// going on together do so one at a time (see goOnNow).

import { useState, useSyncExternalStore } from 'react'
import { AFTER_RESET_MS, continuesLimitedChats, isHere, LIMIT_CONTINUES_MAX, limitHasRoom, limitWaitNow, vendorById, type ClaudeStreamEvent, type LimitWait, type Session, type VendorUsage } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'
import { goOnNow, goOnSince } from './terminalGoOn'
import { entries, looksAfter, sessionsSource, settingsSource } from './terminalState'

interface Limit {
  /** The window that is used up (`five_hour`, `seven_day`…), when the agent says. */
  window?: string
  /** When it resets (ms), when the agent says. */
  resetsAt?: number
  /** When the session was stopped (ms). */
  stoppedAt: number
  /** The app was to go on with it, and the time is long past: the person is asked. */
  overdue?: true
}

export const USAGE_LIMIT_CONTINUE = 'Continue where you left off.'
/** How often a session whose time has come looks whether it may go on, and one not running here yet whether it does. */
const LOOK_MS = 1000
const LOOK_NOT_RUNNING_MS = 10_000
/** The longest sleep between two looks: a timer does not run while the computer sleeps. */
const LOOK_MAX_MS = 10 * 60_000

let all = new Map<string, Limit>()
/** Asked to go on by the app and not begun yet, and whether before the reset: refused then, it waits for the reset. */
const asked = new Map<string, { early: boolean }>()
/** In a turn the app asked for. */
const ours = new Set<string>()
/** How many times in a row the app has had each go on, with no turn of anyone else's since. */
const inARow = new Map<string, number>()
/** Since when each has been free to go on. */
const dueSince = new Map<string, number>()
let readings: readonly VendorUsage[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let save: (sessionId: string, wait: LimitWait | undefined) => void = () => {}
const { subscribe, tell } = createListeners()

const waitOf = (sessionId: string): LimitWait | undefined => sessionsSource().find((s) => s.id === sessionId)?.limitWait

function set(sessionId: string, next: Limit | undefined): void {
  if (!next && !all.has(sessionId)) return
  const copy = new Map(all)
  if (next) copy.set(sessionId, next)
  else copy.delete(sessionId)
  all = copy
  tell()
}

/** The limit is lifted, or the person went on by hand: nothing to say, and nothing to go on with later. */
function clear(sessionId: string): void {
  set(sessionId, undefined)
  dueSince.delete(sessionId)
  if (waitOf(sessionId)) save(sessionId, undefined)
}

/** Where a choice is saved, and the usage as it is read: the window's first render sets it. */
export function watchLimitWaits(saver: typeof save): () => void {
  save = saver
  const off = window.oyakata.onUsage((list) => {
    readings = list
    look()
  })
  look()
  return () => {
    off()
    clearTimeout(timer)
    timer = undefined
  }
}

/** Goes on with each session whose limit is lifted, and sets when to look next. Nothing runs while none waits. */
export function look(): void {
  clearTimeout(timer)
  timer = undefined
  const now = Date.now()
  let next = Infinity
  for (const session of sessionsSource()) {
    const wait = session.limitWait
    if (!wait || session.archived) continue
    // The usage read here is this computer's sign-in, which another machine's agent may not share.
    const due = limitWaitNow(wait, now, isHere(session.cwd) && limitHasRoom(wait, session, readings))
    if (due === 'overdue') {
      set(session.id, { stoppedAt: wait.stoppedAt, overdue: true, ...(wait.window ? { window: wait.window } : {}) })
      save(session.id, undefined)
      continue
    }
    // Not this window's to go on with, or not yet: its terminal is made a moment after the app starts.
    if (!looksAfter(session.id)) {
      next = Math.min(next, LOOK_NOT_RUNNING_MS)
      continue
    }
    if (due === 'wait') {
      dueSince.delete(session.id)
      next = Math.min(next, wait.resetsAt + AFTER_RESET_MS - now)
      continue
    }
    const e = entries.get(session.id)
    if (!e?.stream || e.status === 'not-started' || e.status === 'exited') {
      asked.delete(session.id)
      next = Math.min(next, LOOK_NOT_RUNNING_MS)
      continue
    }
    next = Math.min(next, LOOK_MS)
    if (asked.has(session.id) || e.status === 'working' || e.status === 'needs-approval') continue
    if (!dueSince.has(session.id)) dueSince.set(session.id, now)
    goOnSince.set(session.id, dueSince.get(session.id)!)
    if (goOnNow(session.id)) goOn(session.id, due === 'early')
  }
  if (next !== Infinity) timer = setTimeout(look, Math.min(Math.max(next, 0), LOOK_MAX_MS))
}

function goOn(sessionId: string, early: boolean): void {
  asked.set(sessionId, { early })
  const before = inARow.get(sessionId) ?? 0
  inARow.set(sessionId, before + 1)
  // The person explicitly chose this continuation after reading the interrupted turn. Not sent when
  // a message of theirs is on its way: that one goes on with the work.
  void window.oyakata.streamSend(sessionId, USAGE_LIMIT_CONTINUE, [], 'composer', true).catch(() => false).then((sent) => {
    if (!sent) {
      asked.delete(sessionId)
      inARow.set(sessionId, before)
      return
    }
    // Refused already, its answer here before this one: what was noted then stays.
    if (!asked.has(sessionId)) return
    set(sessionId, undefined)
    dueSince.delete(sessionId)
    // One asked early keeps its choice until the turn begins: refused, or the app closed, it waits on.
    if (!early) save(sessionId, undefined)
  })
}

/** What a chat's stream says of limits: one reached is kept; the limit lifted, or a turn begun, clears it. */
export function noteUsageLimit(sessionId: string, event: ClaudeStreamEvent): void {
  noteLimit(sessionId, event)
  if (event.kind === 'turn-end') ours.delete(sessionId)
}

function noteLimit(sessionId: string, event: ClaudeStreamEvent): void {
  if (event.kind === 'rate-limit' && event.status === 'rejected') {
    const kept = all.get(sessionId)
    const again = asked.get(sessionId)
    asked.delete(sessionId)
    // A message of the person's since they chose was refused: the choice was for the work before it.
    const theirs = !again && !ours.has(sessionId) && sessionsSource().find((s) => s.id === sessionId)?.personPending === true
    if (theirs) inARow.delete(sessionId)
    if (!again && !theirs && kept && kept.window === event.window && kept.resetsAt === event.resetsAt) return
    const limit: Limit = { window: event.window, resetsAt: event.resetsAt, stoppedAt: Date.now() }
    set(sessionId, limit)
    dueSince.delete(sessionId)
    if (!looksAfter(sessionId)) return
    const chosen = !!waitOf(sessionId)
    const goesOn = (chosen && !theirs) || (continuesLimitedChats(settingsSource()) && (inARow.get(sessionId) ?? 0) < LIMIT_CONTINUES_MAX)
    // Asked at the reset and refused still: the person is asked again.
    if (!goesOn || limit.resetsAt === undefined || (again && !again.early)) {
      if (chosen) save(sessionId, undefined)
    } else save(sessionId, { resetsAt: limit.resetsAt, stoppedAt: limit.stoppedAt, ...(limit.window ? { window: limit.window } : {}), ...(again ? { refusedEarly: true as const } : {}) })
  } else if (event.kind === 'rate-limit' || event.kind === 'message-start' || (event.kind === 'turn-end' && asked.has(sessionId))) {
    // A turn asked for that ended without a word of the limit ended for another reason.
    if (event.kind === 'message-start') {
      if (asked.has(sessionId)) ours.add(sessionId)
      else if (!ours.has(sessionId)) inARow.delete(sessionId)
    }
    asked.delete(sessionId)
    clear(sessionId)
  }
}

/** The person stopped it, or its session is gone from here. A choice saved with a session put away is not taken back. */
export function forgetUsageLimit(sessionId: string, choiceToo = true): void {
  asked.delete(sessionId)
  ours.delete(sessionId)
  inARow.delete(sessionId)
  if (choiceToo) return clear(sessionId)
  set(sessionId, undefined)
  dueSince.delete(sessionId)
}

/** Resuming the queue by hand replaces a continuation scheduled for this limit. */
export function cancelLimitContinuation(sessionId: string): void {
  if (waitOf(sessionId)) save(sessionId, undefined)
}

export function limitWindowLabel(window: string | undefined): string {
  if (window === 'five_hour') return t('5-hour')
  if (window === 'seven_day') return t('weekly')
  return t('usage')
}

/** A time as the person reads it: the clock alone today, with the day when it is another. */
export function resetTimeText(at: number, now = Date.now()): string {
  const d = new Date(at)
  const today = new Date(now)
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

export function UsageLimitBar(props: { session: Session }) {
  const id = props.session.id
  const seen = useSyncExternalStore(subscribe, () => all.get(id))
  const wait = props.session.limitWait
  /** The last press of Continue sent nothing. */
  const [refused, setRefused] = useState(false)
  // After the app starts again, only the saved choice tells of the limit.
  const limit = seen ?? wait
  if (!limit) return null
  const agent = vendorById(props.session.vendor).label
  const kind = limitWindowLabel(limit.window)
  const canSchedule = limit.resetsAt !== undefined
  return (
    <div className="sign-in-bar usage-limit" role="status">
      <span>
        {canSchedule
          ? t('{agent} hit its {kind} limit. It resets at {time}.', { agent, kind, time: resetTimeText(limit.resetsAt!) })
          : t('{agent} hit its {kind} limit.', { agent, kind })}
        {wait && canSchedule ? ' ' + t('The app will continue then.') : ''}
        {seen?.overdue && refused ? ' ' + t('The message could not be sent. Try again in a moment.') : ''}
      </span>
      {seen?.overdue && (
        <button className="mini" onClick={() => {
          setRefused(false)
          void window.oyakata.streamSend(id, USAGE_LIMIT_CONTINUE, [], 'composer', true).catch(() => false).then((sent) => setRefused(!sent))
        }}>
          {t('Continue')}
        </button>
      )}
      {canSchedule && (
        <button className="mini" onClick={() => {
          if (!seen) set(id, limit)
          save(id, wait ? undefined : { resetsAt: limit.resetsAt!, stoppedAt: limit.stoppedAt, ...(limit.window ? { window: limit.window } : {}) })
        }}>
          {wait ? t('Do not continue automatically') : t('Continue when it resets')}
        </button>
      )}
    </div>
  )
}
