// What a pane says when its agent's usage limit stopped it: which limit, when it resets, and, if
// the person chose it for this session, that the app goes on by itself at that time. Off until
// chosen, and the choice is for the limit shown (a later limit asks again). Only the window that
// looks after the session's terminal sends, so two windows do not both go on.

import { useSyncExternalStore } from 'react'
import { vendorById, type ClaudeStreamEvent, type Session } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'
import { sendMessage } from './terminalSend'
import { looksAfter } from './terminalState'

interface Limit {
  /** The window that is used up (`five_hour`, `seven_day`…), when the agent says. */
  window?: string
  /** When it resets (ms), when the agent says. */
  resetsAt?: number
  auto: boolean
}

export const USAGE_LIMIT_CONTINUE = 'Continue where you left off.'
/** A moment after the reset, so the limit is surely lifted when the message arrives. */
const AFTER_RESET_MS = 5000

let all = new Map<string, Limit>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const { subscribe, tell } = createListeners()

function set(sessionId: string, next: Limit | undefined): void {
  const timer = timers.get(sessionId)
  if (timer !== undefined) clearTimeout(timer)
  timers.delete(sessionId)
  const copy = new Map(all)
  if (next) copy.set(sessionId, next)
  else copy.delete(sessionId)
  all = copy
  if (next?.auto && next.resetsAt !== undefined) {
    const wait = Math.max(0, next.resetsAt + AFTER_RESET_MS - Date.now())
    timers.set(sessionId, setTimeout(() => goOn(sessionId), wait))
  }
  tell()
}

function goOn(sessionId: string): void {
  timers.delete(sessionId)
  if (!all.get(sessionId)?.auto) return
  // The person explicitly chose this continuation after reading the interrupted turn.
  if (looksAfter(sessionId)) void sendMessage(sessionId, USAGE_LIMIT_CONTINUE, '', [], 'composer')
  set(sessionId, undefined)
}

/** What a chat's stream says of limits: one reached is kept; the limit lifted, or a turn begun, clears it. */
export function noteUsageLimit(sessionId: string, event: ClaudeStreamEvent): void {
  if (event.kind === 'rate-limit') {
    if (event.status === 'rejected') {
      const kept = all.get(sessionId)
      if (kept && kept.window === event.window && kept.resetsAt === event.resetsAt) return
      set(sessionId, { window: event.window, resetsAt: event.resetsAt, auto: kept?.auto ?? false })
    } else if (all.has(sessionId)) set(sessionId, undefined)
  } else if (event.kind === 'message-start' && all.has(sessionId)) set(sessionId, undefined)
}

export function forgetUsageLimit(sessionId: string): void {
  if (all.has(sessionId)) set(sessionId, undefined)
}

/** Resuming the queue by hand replaces a continuation scheduled for this limit. */
export function cancelLimitContinuation(sessionId: string): void {
  const limit = all.get(sessionId)
  if (limit?.auto) set(sessionId, { ...limit, auto: false })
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
  const limit = useSyncExternalStore(subscribe, () => all.get(id))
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
        {limit.auto && canSchedule ? ' ' + t('The app will continue then.') : ''}
      </span>
      {canSchedule && (
        <button className="mini" onClick={() => set(id, { ...limit, auto: !limit.auto })}>
          {limit.auto ? t('Do not continue automatically') : t('Continue when it resets')}
        </button>
      )}
    </div>
  )
}
