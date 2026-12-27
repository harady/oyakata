// What a pane says when its agent's usage limit stopped it: which limit, when it resets, and, if
// the person chose it for this session, that the app goes on by itself at that time, or sooner once
// the usage read since shows room again. Off until chosen, and the choice is for the limit shown (a
// later limit asks again). It is saved with the session (see limitWait.ts in core). Only the window
// that looks after the session's terminal sends, so two windows do not both go on, and sessions
// going on together do so one at a time (see goOnNow).

import { useSyncExternalStore, type ReactNode } from 'react'
import { AFTER_RESET_MS, continuesLimitedChats, isHere, sameAccountFolder, LIMIT_CONTINUES_MAX, limitHasRoom, limitWaitNow, USAGE_LIMIT_CONTINUE, type ClaudeStreamEvent, type LimitWait, type Session, type SessionLimit, type VendorId, type VendorUsage } from '@oyakata/core'
import { LimitBand } from './limitBand'
import { onResetUsed, ResetCreditButton, useResetCreditSaid } from './resetCredit'
import { createListeners } from './listeners'
import { goOnNow, goOnSince } from './terminalGoOn'
import { entries, looksAfter, sessionsSource, settingsSource } from './terminalState'

/** How often a session whose time has come looks whether it may go on, and one not running here yet whether it does. */
const LOOK_MS = 1000
const LOOK_NOT_RUNNING_MS = 10_000
/** The longest sleep between two looks: a timer does not run while the computer sleeps. */
const LOOK_MAX_MS = 10 * 60_000

let all = new Map<string, SessionLimit>()
/** Asked to go on by the app and not begun yet, and whether before the reset: refused then, it waits for the reset. */
const asked = new Map<string, { early: boolean }>()
/** In a turn the app asked for. */
const ours = new Set<string>()
/** How many times in a row the app has had each go on, with no turn of anyone else's since. */
const inARow = new Map<string, number>()
/** Since when each has been free to go on. */
const dueSince = new Map<string, number>()
let readings: readonly VendorUsage[] = []
/** Being handed off, and how many times over: not gone on with meanwhile. */
const handing = new Map<string, number>()
/**
 * The bots' work conversations at what the bot was given (or not known yet to be), and whether each
 * goes on by itself (its bot not paused): the main process wakes them once the limit is lifted (see
 * main/botWakes.ts), so nothing here does too. A turn of the person's there is as in any chat.
 */
let botWork: ReadonlyMap<string, boolean> = new Map()
let timer: ReturnType<typeof setTimeout> | undefined
let save: (sessionId: string, wait: LimitWait | undefined) => void = () => {}
const { subscribe, tell } = createListeners()

const waitOf = (sessionId: string): LimitWait | undefined => sessionsSource().find((s) => s.id === sessionId)?.limitWait

/** `here`: only this window is done with it (it draws the session no longer), so the phones are not told. */
function set(sessionId: string, next: SessionLimit | undefined, here = false): void {
  // Told also when this window, made since, has none: the main process may (see sessionLimits.ts).
  if (!here) window.oyakata.limitSaid(sessionId, next ?? null)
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

export function noteBotWork(work: ReadonlyMap<string, boolean>): void {
  botWork = work
  tell()
  look()
}

/** Where a choice is saved, and the usage as it is read: the window's first render sets it. */
export function watchLimitWaits(saver: typeof save): () => void {
  save = saver
  const off = window.oyakata.onUsage((list) => {
    readings = list
    look()
  })
  const offReset = onResetUsed(limitWasReset)
  look()
  return () => {
    off()
    offReset()
    clearTimeout(timer)
    timer = undefined
  }
}

/**
 * A reset of the limits of Codex's `account` was used: a chat of it that is not to go on by itself is
 * told no more of the limit. One that is goes on once the usage read shows room (see look).
 */
function limitWasReset(account: string | undefined): void {
  for (const session of sessionsSource()) {
    if (session.vendor !== 'codex' || session.archived || !isHere(session.cwd) || !sameAccountFolder(session.account?.folder, account)) continue
    if (!all.has(session.id) || waitOf(session.id) || botWork.has(session.id)) continue
    clear(session.id)
  }
  look()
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
    // Left as it is, rather than taken back: what is known of the bot may be of the turn before.
    if (botWork.has(session.id)) continue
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
    if (handing.has(session.id) || asked.has(session.id) || e.status === 'working' || e.status === 'needs-approval') continue
    if (!dueSince.has(session.id)) dueSince.set(session.id, now)
    goOnSince.set(session.id, dueSince.get(session.id)!)
    if (goOnNow(session.id) === true) goOn(session.id, due === 'early')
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
    // Another session has its work until this limit resets: the setting does not have both go on.
    const handedTo = kept?.window === event.window && (kept?.resetsAt === undefined || Date.now() < kept.resetsAt) ? kept?.handedTo : undefined
    const limit: SessionLimit = { window: event.window, resetsAt: event.resetsAt, stoppedAt: Date.now(), ...(handedTo ? { handedTo } : {}) }
    set(sessionId, limit)
    dueSince.delete(sessionId)
    // What stopped was given to its bot; said before that is known here, look() leaves it alone.
    if (!looksAfter(sessionId) || (botWork.has(sessionId) && !theirs)) return
    const chosen = !!waitOf(sessionId)
    const goesOn = (chosen && !theirs) || (!handedTo && continuesLimitedChats(settingsSource()) && (inARow.get(sessionId) ?? 0) < LIMIT_CONTINUES_MAX)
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
  set(sessionId, undefined, true)
  dueSince.delete(sessionId)
}

/** The limit a phone acts on, for a window made since it was reached. */
export function knowLimit(sessionId: string, limit: SessionLimit | undefined): void {
  if (limit && !all.has(sessionId)) set(sessionId, limit)
}

/** The person chose that it goes on by itself at the reset, or took that back; false when it is at no limit that says when it resets. */
export function chooseLimitWait(sessionId: string, on: boolean): boolean {
  const limit = all.get(sessionId) ?? waitOf(sessionId)
  if (!limit || (on && limit.resetsAt === undefined)) return false
  if (!all.has(sessionId)) set(sessionId, limit)
  save(sessionId, on ? { resetsAt: limit.resetsAt!, stoppedAt: limit.stoppedAt, ...(limit.window ? { window: limit.window } : {}) } : undefined)
  return true
}

/** When the limit a chat is at resets (ms), as its agent says it there. */
export const useChatLimitReset = (sessionId: string | undefined): number | undefined =>
  useSyncExternalStore(subscribe, () => (sessionId ? all.get(sessionId)?.resetsAt : undefined))

/** Whether another agent is being given its work now, or which session has it. */
export const handedOff = (sessionId: string): string | null => (handing.has(sessionId) ? 'now' : (all.get(sessionId)?.handedTo?.id ?? null))

/** Resuming the queue by hand replaces a continuation scheduled for this limit. */
export function cancelLimitContinuation(sessionId: string): void {
  if (waitOf(sessionId)) save(sessionId, undefined)
}

/**
 * Hands a session off. It does not go on by itself meanwhile, nor, once another session has its work,
 * for this limit; when none was opened, its choice to go on stays.
 */
export async function handingOff(sessionId: string, handOff: () => Promise<{ id: string; vendor: VendorId } | null>): Promise<void> {
  handing.set(sessionId, (handing.get(sessionId) ?? 0) + 1)
  try {
    const handedTo = await handOff()
    const limit = all.get(sessionId) ?? waitOf(sessionId)
    if (!handedTo || !limit) return
    set(sessionId, { stoppedAt: limit.stoppedAt, handedTo, ...(limit.window ? { window: limit.window } : {}), ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}) })
    cancelLimitContinuation(sessionId)
  } finally {
    const left = handing.get(sessionId)! - 1
    if (left) handing.set(sessionId, left)
    else handing.delete(sessionId)
    look()
  }
}

/** `handOff` (see LimitHandOff) is shown until another session has taken over, and again once that one is gone. */
export function UsageLimitBar(props: { session: Session; handOff?: ReactNode; hasSession: (id: string) => boolean; onOpenSession: (id: string) => void }) {
  const id = props.session.id
  const seen = useSyncExternalStore(subscribe, () => all.get(id))
  // After the app starts again, only the saved choice tells of the limit.
  const limit = seen ?? props.session.limitWait
  // Only of a press since this chat stopped; one that went through clears the band (see limitWasReset).
  const resetSaid = useResetCreditSaid(props.session.account?.folder, limit?.stoppedAt ?? Infinity, true)
  if (!limit) return null
  const bots = botWork.get(id)
  const handedTo = seen?.handedTo && props.hasSession(seen.handedTo.id) ? seen.handedTo : undefined
  // Codex's resets are of this computer's sign-in: not offered for a chat that runs on another machine.
  const resets = props.session.vendor === 'codex' && isHere(props.session.cwd) && !handedTo
  return (
    <LimitBand
      vendor={props.session.vendor}
      limit={{ window: limit.window, resetsAt: limit.resetsAt, overdue: seen?.overdue, handedTo }}
      goesOn={bots ?? !!props.session.limitWait}
      onContinue={() => window.oyakata.streamSend(id, USAGE_LIMIT_CONTINUE, [], 'composer', true).catch(() => false)}
      onChoose={bots === undefined ? (on) => void chooseLimitWait(id, on) : undefined}
      onOpenSession={props.onOpenSession}
      handOff={bots === undefined && props.handOff}
      said={resets ? resetSaid || undefined : undefined}
      reset={resets && <ResetCreditButton account={props.session.account?.folder} accountName={props.session.account?.name} now={Date.now()} since={limit.stoppedAt} />}
    />
  )
}
