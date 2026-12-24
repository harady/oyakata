// A chat its agent's usage limit stopped, that the person chose to have go on by itself: at the time
// the limit resets, or sooner once the usage read since shows room again (a reset used, more bought).
// The choice is saved with the session, so it holds while the app is closed.

import { accountKey } from './accounts.ts'
import type { ClaudeStreamEvent } from './claudeStream.ts'
import type { AppState, Session, VendorId } from './index.ts'
import { USAGE_HIGH_PERCENT, type VendorUsage } from './usage.ts'

export interface LimitWait {
  /** When the limit resets (ms), as the agent said. */
  resetsAt: number
  /** When it stopped the session (ms): only usage read after this says anything of it. */
  stoppedAt: number
  /** The window that is used up (`five_hour`, `seven_day`...), when the agent says. */
  window?: string
  /** Asked to go on before that time and refused again: it waits for the time itself. */
  refusedEarly?: true
}

/** A limit that stopped a chat, as the app has it while it runs: said by the agent, whatever the person chose. */
export interface SessionLimit {
  /** The window that is used up (`five_hour`, `seven_day`...), when the agent says. */
  window?: string
  /** When it resets (ms), when the agent says. */
  resetsAt?: number
  /** When the session was stopped (ms). */
  stoppedAt: number
  /** The app was to go on with it, and the time is long past: the person is asked. */
  overdue?: true
  /** The session that took over from it while this limit held. */
  handedTo?: { id: string; vendor: VendorId }
}

/** What a chat is sent to go on after its limit. */
export const USAGE_LIMIT_CONTINUE = 'Continue where you left off.'

/** The limit a chat is at after what its stream says: one reached, still the same one, or none once it is lifted or a reply begins. */
export function limitAfter(limit: SessionLimit | undefined, event: ClaudeStreamEvent, now: number): SessionLimit | undefined {
  if (event.kind === 'message-start') return undefined
  if (event.kind !== 'rate-limit') return limit
  if (event.status !== 'rejected') return undefined
  if (limit && limit.window === event.window && limit.resetsAt === event.resetsAt) return limit
  return { stoppedAt: now, ...(event.window ? { window: event.window } : {}), ...(event.resetsAt ? { resetsAt: event.resetsAt } : {}) }
}

/** A limit as a window's page tells it, checked; undefined unless it is whole. */
export function parseSessionLimit(raw: unknown): SessionLimit | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { window, resetsAt, stoppedAt, overdue, handedTo } = raw as Record<string, unknown>
  const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (!time(stoppedAt)) return undefined
  const to = handedTo && typeof handedTo === 'object' ? (handedTo as Record<string, unknown>) : null
  return {
    stoppedAt,
    ...(typeof window === 'string' && /^[a-z_]{1,40}$/.test(window) ? { window } : {}),
    ...(time(resetsAt) ? { resetsAt } : {}),
    ...(overdue === true ? { overdue: true as const } : {}),
    ...(to && typeof to.id === 'string' && typeof to.vendor === 'string' ? { handedTo: { id: to.id, vendor: to.vendor as VendorId } } : {}),
  }
}

/** A moment after the reset, so the limit is surely lifted when the message arrives. */
export const AFTER_RESET_MS = 5000
/** A session that could not go on for this long after the reset (the app was closed) is left to the person. */
export const LIMIT_OVERDUE_MS = 24 * 3600_000

/** With the setting on, a chat goes on by itself this many times in a row; then the person is asked. */
export const LIMIT_CONTINUES_MAX = 3

/** The windows the agents name when they stop, as a usage reading labels them. A limit of one model is not among them. */
const WINDOW_LABELS: Record<string, string> = { five_hour: '5h', seven_day: 'Week' }

/**
 * Whether usage read since the session stopped shows room again: well under the limit in the window
 * that was used up, and none of the other used up. A window no reading tells apart says nothing.
 */
export function limitHasRoom(wait: LimitWait, session: Pick<Session, 'vendor' | 'account'>, readings: readonly VendorUsage[]): boolean {
  const label = wait.window ? WINDOW_LABELS[wait.window] : undefined
  if (!label) return false
  const account = session.account ? accountKey(session.account.folder) : ''
  const usage = readings.find((u) => u.vendor === session.vendor && (u.account ? accountKey(u.account) : '') === account)
  if (usage?.state !== 'ok' || usage.readAt <= wait.stoppedAt) return false
  const hit = usage.windows.find((w) => w.label === label)
  if (!hit || hit.usedPercent >= USAGE_HIGH_PERCENT || (hit.readAt ?? usage.readAt) <= wait.stoppedAt) return false
  return usage.windows.every((w) => w.usedPercent < 100 || !Object.values(WINDOW_LABELS).includes(w.label))
}

/** What to do now with a session that waits: go on, wait, or (`overdue`) leave it to the person. */
export function limitWaitNow(wait: LimitWait, now: number, hasRoom: boolean): 'wait' | 'early' | 'reset' | 'overdue' {
  if (now - wait.resetsAt > LIMIT_OVERDUE_MS) return 'overdue'
  if (now >= wait.resetsAt + AFTER_RESET_MS) return 'reset'
  return hasRoom && !wait.refusedEarly ? 'early' : 'wait'
}

/** A saved choice, read back; undefined unless it is whole. */
export function parseLimitWait(raw: unknown): LimitWait | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { resetsAt, stoppedAt, window, refusedEarly } = raw as Record<string, unknown>
  const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (!time(resetsAt) || !time(stoppedAt)) return undefined
  return {
    resetsAt,
    stoppedAt,
    ...(typeof window === 'string' && /^[a-z_]{1,40}$/.test(window) ? { window } : {}),
    ...(refusedEarly === true ? { refusedEarly: true as const } : {}),
  }
}

/** Sets or takes back the choice to go on by itself once the limit is lifted. */
export function setLimitWait(state: AppState, sessionId: string, wait: LimitWait | undefined): AppState {
  if (!state.sessions.some((s) => s.id === sessionId && (wait || s.limitWait))) return state
  return { ...state, sessions: state.sessions.map((s) => {
    if (s.id !== sessionId) return s
    const { limitWait: _before, ...rest } = s
    return wait ? { ...rest, limitWait: wait } : rest
  }) }
}
