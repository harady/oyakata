// Scheduled tasks: an agent started at set times, with a prompt, in a folder. This is what decides
// when: the schedules, the next time each is due, what to do with times missed while the app was
// not running or the computer slept, and the record of each run. Starting the session is the app's.
//
// Times are the computer's local time. A schedule is one of the usual few (every hour, every day,
// weekdays, chosen days of the week) or a cron line of five fields for anything else. A manual task
// has no time: it runs only when asked.
//
// Missed times are not made up one by one: when the app finds it missed some (it was not running,
// or the computer slept), it runs once, for the latest one, if that was within a week, and records
// the older ones as skipped. A run still going when the next is due makes that one skipped too.

import { cleanAccount, hasAccounts, type VendorAccount } from './accounts.ts'
import { cleanLaunchOptions, type LaunchOptions } from './launch.ts'
import type { VendorId } from './index.ts'
import { isHere } from './place.ts'
import { PULL_REQUEST_SIGNALS, type PullRequestSignal } from './pullRequestWatch.ts'
import { withoutApiKeys } from './apiKeysInText.ts'
import { unknownKeys } from './unknownKeys.ts'

export type Schedule =
  | { kind: 'hourly'; minute: number }
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  /** `days`: 0 Sunday to 6 Saturday. */
  | { kind: 'weekly'; days: number[]; hour: number; minute: number }
  /** Five fields: minute, hour, day of the month, month, day of the week (0 or 7 Sunday). */
  | { kind: 'cron'; expression: string }
  /** No time: the task runs only when asked ("Run now"). */
  | { kind: 'manual' }

/** The id of the one-off task a phone's new session is started as (never saved): the start is not announced as a scheduled run. */
export const PHONE_START_TASK_ID = 'phone-start'

export interface ScheduledTask {
  id: string
  name: string
  /** Paused tasks keep their schedule and history, and do not run. */
  enabled: boolean
  schedule: Schedule
  vendor: VendorId
  cwd: string
  prompt: string
  /** The model, effort and permission mode each run starts with, as a new session's are chosen. */
  launch?: LaunchOptions
  /** The agent's account each run uses (see accounts.ts); none: its usual one. */
  account?: VendorAccount
  /** Each run in a new git worktree of the folder's repository. */
  worktree?: boolean
  /** Set for a start a phone asks for, never saved: the branch that worktree starts from. */
  worktreeFrom?: string
  /** A shell task run by the app itself, with no tab or session: its history says whether it completed or failed, and its last line. */
  background?: boolean
  /**
   * A bot (its ID) that is given the prompt at each run, as something that came in for it, instead of
   * a session started: it wakes as for anything else (its wait, its wake limit and its agent's usage
   * limit apply). Its agent and folder are the bot's own.
   */
  botId?: string
  /** Each run goes on in the session of the previous run (when it is still there), not in a new one. Not with a worktree per run. */
  reuseSession?: boolean
  /** Set by the app as a run starts, never saved: the session a reusing run goes on in. */
  continueSessionId?: string
  /**
   * A short command run in the folder before each scheduled run: one that ends with an error (or
   * does not end in time) skips that run. "Run now" does not look at it.
   */
  precheck?: string
  /** How long a missed run is eligible to catch up. Unset means a week. */
  catchUpMinutes?: number
  /**
   * A pull request of the folder's repository that also starts a run when it changes (whatever the
   * schedule says; a manual task runs only for it): each run gets what changed, fenced as written by
   * others, after the prompt. Cleared by the app when the pull request is over or the watch ends.
   */
  pullRequest?: { number: number; signals?: PullRequestSignal[] }
  /** Each run goes on in this one chat, which stays as the person has it: no other is started for it. */
  chat?: ScheduledChat
  createdAt: number
}

export type ScheduledTaskEdit = Pick<ScheduledTask, 'id' | 'vendor' | 'cwd' | 'botId'> & { fields: Partial<ScheduledTask> }

/** Changes relative to the form when opened. An explicit undefined clears an optional field. */
export function scheduledTaskChanges(opened: ScheduledTask, draft: ScheduledTask): ScheduledTaskEdit {
  const changes: Record<string, unknown> = {}
  for (const key of ['name', 'prompt', 'schedule', 'vendor', 'cwd', 'launch', 'account', 'botId', 'worktree', 'background', 'reuseSession', 'precheck', 'catchUpMinutes'] as const) {
    if (JSON.stringify(opened[key]) !== JSON.stringify(draft[key])) changes[key] = draft[key]
  }
  // Keep settings with the agent or folder they were chosen for, including empty choices.
  // A different window may have saved new settings for the old target since the form opened.
  if (opened.vendor !== draft.vendor || opened.botId !== draft.botId) {
    changes.launch = draft.launch
    changes.account = draft.account
  }
  if (opened.cwd !== draft.cwd) {
    changes.precheck = draft.precheck
    changes.background = draft.background
    changes.worktree = draft.worktree
  }
  return { id: opened.id, vendor: opened.vendor, cwd: opened.cwd, botId: opened.botId, fields: changes as Partial<ScheduledTask> }
}

/** The chat a task goes on in. */
export interface ScheduledChat {
  sessionId: string
  /** From then on it does not run, until the person says to go on. */
  until?: number
  /** How much the chat might do unasked when the person confirmed it (see sessionPermissionLevel): one that may do more now is not sent it. */
  level?: number
  /** Why the app paused it: its time is over, the chat was put away or removed, is on another machine, or may do more now. */
  paused?: ChatPause
}
export type ChatPause = 'over' | 'gone' | 'elsewhere' | 'looser'
/** How many days a task goes on in a chat before the person is asked again. */
export const SCHEDULED_CHAT_DAYS = 30
const CHAT_PAUSES: readonly unknown[] = ['over', 'gone', 'elsewhere', 'looser'] satisfies ChatPause[]

/** What an agent asks to have sent in its own chat at set times, for the person to confirm. */
export interface ScheduleHereAsk {
  id: string
  sessionId: string
  name: string
  schedule: Schedule
  prompt: string
  until: number
}

export type ScheduledRunStatus =
  /** A session was started for it. */
  | 'started'
  /** Not started: the task's previous run was still going. */
  | 'skipped-running'
  /** Not started: missed while the app was not running or the computer slept, and not the latest missed. */
  | 'skipped-missed'
  /** Not started: its check (`precheck`) did not pass (`detail` says how it ended). */
  | 'skipped-check'
  /** The machine its folder is on could not be reached for as long as it was to be caught up with, or till its next time. */
  | 'skipped-apart'
  /** Not sent: the chat's agent is at its usage limit. */
  | 'skipped-limit'
  /** Not sent: the person took it back while its session was not free for it. */
  | 'skipped-canceled'
  /** Given to a bot whose agent's usage limit stopped its turn: it is given again once the limit is lifted. */
  | 'limited'
  /** A background run ended with no error (`detail` is the last line it wrote). */
  | 'completed'
  /** Starting its session failed, a background run ended with an error, or the turn of the bot given it did (`detail` says why). */
  | 'failed'

export interface ScheduledRun {
  taskId: string
  /** The time it was due. */
  dueAt: number
  /** When the app acted on it. */
  at: number
  status: ScheduledRunStatus
  /** The session started for it. */
  sessionId?: string
  detail?: string
  /** Started by "Run now", not by the schedule. */
  manual?: boolean
}

/**
 * The last run given to a bot, of `runs`, newest first: not one from before the task was the bot's,
 * which started a session or a command.
 */
export function lastRunGivenToBot(runs: readonly ScheduledRun[]): ScheduledRun | undefined {
  return runs.find((r) => (r.status === 'completed' || r.status === 'failed' || r.status === 'limited') && !r.sessionId && !!r.detail?.startsWith('Given to the bot'))
}

/**
 * How many runs of a task were skipped since `since` as the session of its last one was still going,
 * of `runs`, oldest first: undefined when `sessionId` is not that session. `more`: older ones may no longer be kept.
 */
export function runsSkippedFor(runs: readonly ScheduledRun[], sessionId: string, since: number): { count: number; more: boolean } | undefined {
  const last = runs.findLastIndex((r) => r.status === 'started')
  if (last < 0 || runs[last]!.sessionId !== sessionId) return undefined
  const after = runs.slice(last + 1)
  return { count: after.filter((r) => r.status === 'skipped-running' && r.at >= since).length, more: last === 0 && runs.length >= SCHEDULED_RUNS_KEPT && !!after[0] && after[0].at >= since }
}

/** Missed times older than this are not run, only recorded as skipped. */
export const SCHEDULED_CATCH_UP_MS = 7 * 24 * 60 * 60 * 1000
export const SCHEDULED_CATCH_UP_MAX_MINUTES = SCHEDULED_CATCH_UP_MS / 60_000
/** The longest a task's check can be, in characters. */
export const SCHEDULED_PRECHECK_MAX = 1000
/** Runs kept per task: the oldest go first. */
export const SCHEDULED_RUNS_KEPT = 50
/** How many missed times are recorded one by one; more are counted in one record. */
const MISSED_LISTED = 20

// --- Cron ---------------------------------------------------------------------------------------

interface CronFields {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  /** Whether day of the month and day of the week were both restricted (then either matches, as cron does). */
  eitherDay: boolean
}

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function cronField(text: string, [lo, hi]: [number, number]): Set<number> | null {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!m) return null
    const step = m[4] === undefined ? 1 : Number(m[4])
    let from = lo
    let to = hi
    if (m[1] !== '*') {
      from = Number(m[2])
      to = m[3] === undefined ? (m[4] === undefined ? from : hi) : Number(m[3])
    }
    if (!(step >= 1) || from < lo || to > hi || from > to) return null
    for (let v = from; v <= to; v += step) out.add(v)
  }
  return out.size ? out : null
}

/** A cron line's fields, or null when it is not five valid fields. */
export function parseCron(expression: string): CronFields | null {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const fields = parts.map((p, i) => cronField(p, RANGES[i]!))
  if (fields.some((f) => !f)) return null
  const [minutes, hours, days, months, weekdays] = fields as Set<number>[]
  // 7 is Sunday too.
  if (weekdays!.has(7)) weekdays!.add(0)
  return { minutes: minutes!, hours: hours!, days: days!, months: months!, weekdays: weekdays!, eitherDay: parts[2] !== '*' && parts[4] !== '*' }
}

function cronMatches(f: CronFields, d: Date): boolean {
  if (!f.minutes.has(d.getMinutes()) || !f.hours.has(d.getHours()) || !f.months.has(d.getMonth() + 1)) return false
  const day = f.days.has(d.getDate())
  const weekday = f.weekdays.has(d.getDay())
  return f.eitherDay ? day || weekday : day && weekday
}

// --- Schedules ------------------------------------------------------------------------------------

const inRange = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi

/** A schedule as saved, checked; null when it is not one. */
export function parseSchedule(value: unknown): Schedule | null {
  const s = value as Record<string, unknown> | null
  if (!s || typeof s !== 'object') return null
  switch (s.kind) {
    case 'hourly':
      return inRange(s.minute, 0, 59) ? { kind: 'hourly', minute: s.minute } : null
    case 'daily':
    case 'weekdays':
      return inRange(s.hour, 0, 23) && inRange(s.minute, 0, 59) ? { kind: s.kind, hour: s.hour, minute: s.minute } : null
    case 'weekly': {
      if (!inRange(s.hour, 0, 23) || !inRange(s.minute, 0, 59) || !Array.isArray(s.days)) return null
      const days = [...new Set(s.days)].filter((d): d is number => inRange(d, 0, 6)).sort()
      return days.length && days.length === s.days.length ? { kind: 'weekly', days, hour: s.hour, minute: s.minute } : null
    }
    case 'cron':
      return typeof s.expression === 'string' && parseCron(s.expression) ? { kind: 'cron', expression: s.expression.trim() } : null
    case 'manual':
      return { kind: 'manual' }
    default:
      return null
  }
}

/** Looked ahead at most this far for the next time (a cron line for 29 February finds it within it). */
const LOOK_AHEAD_MINUTES = 5 * 366 * 24 * 60

/** The next time the schedule is due after `after` (a minute's start, by the local clock), or null if never. */
export function nextDue(schedule: Schedule, after: number): number | null {
  // Never due, so not looked for (that would be minute after minute for years).
  if (schedule.kind === 'manual') return null
  if (schedule.kind !== 'hourly' && schedule.kind !== 'cron') return nextClockTime(schedule, after)
  const cron = schedule.kind === 'cron' ? parseCron(schedule.expression) : null
  if (schedule.kind === 'cron' && !cron) return null
  // A line that names its hours runs once at a time the clock shows twice; one for every hour runs both.
  const once = !!cron && cron.hours.size < 24
  // Forward in real time: the clock's own setters go back an hour from inside a repeated one.
  const d = new Date((Math.floor(after / 60_000) + 1) * 60_000)
  const end = after + LOOK_AHEAD_MINUTES * 60_000
  // A day or an hour it cannot be due in is passed over whole, not minute by minute.
  while (d.getTime() <= end) {
    if (!dayCanBeDue(schedule, d, cron)) {
      d.setDate(d.getDate() + 1)
      d.setHours(0, 0, 0, 0)
    } else if (cron && !cron.hours.has(d.getHours())) {
      d.setTime(d.getTime() + (60 - d.getMinutes()) * 60_000)
    } else if ((cron ? cronMatches(cron, d) : schedule.kind === 'hourly' && d.getMinutes() === schedule.minute) && !(once && isRepeat(d))) {
      return d.getTime()
    } else {
      d.setTime(d.getTime() + 60_000)
    }
  }
  return null
}

/** Daily, weekdays and weekly name a time of day: each of their days has it once, clock changes too. */
function nextClockTime(schedule: Extract<Schedule, { hour: number }>, after: number): number | null {
  const from = new Date(after)
  // Eight days on covers the longest wait: a weekly time that has just passed.
  for (let i = 0; i <= 8; i++) {
    // A time the clock skips that day lands as much later; one it shows twice is the first.
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, schedule.hour, schedule.minute)
    if (d.getTime() > after && dayCanBeDue(schedule, d, null)) return d.getTime()
  }
  return null
}

/** Whether the clock has shown this time once already (the hour repeated when it is set back). */
function isRepeat(d: Date): boolean {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()).getTime() < d.getTime()
}

function dayCanBeDue(schedule: Schedule, d: Date, cron: CronFields | null): boolean {
  switch (schedule.kind) {
    case 'weekdays':
      return d.getDay() >= 1 && d.getDay() <= 5
    case 'weekly':
      return schedule.days.includes(d.getDay())
    case 'cron': {
      if (!cron || !cron.months.has(d.getMonth() + 1)) return false
      const day = cron.days.has(d.getDate())
      const weekday = cron.weekdays.has(d.getDay())
      return cron.eitherDay ? day || weekday : day && weekday
    }
    default:
      return true
  }
}

/** The times the schedule was due after `after`, up to and including `until`, oldest first. */
export function dueBetween(schedule: Schedule, after: number, until: number, limit = 10_000): number[] {
  const out: number[] = []
  let t = nextDue(schedule, after)
  while (t !== null && t <= until && out.length < limit) {
    out.push(t)
    t = nextDue(schedule, t)
  }
  return out
}

// --- What to do now -----------------------------------------------------------------------------

export interface DueDecision {
  /** The time to start a run for now (the latest due), or null. */
  run: number | null
  /** Records of the times not run: missed ones, and one skipped for a run still going. */
  skipped: ScheduledRun[]
}

/**
 * What a task should do now: the times it was due since it was last looked at (`since`), up to
 * `now`. The latest is run within the task's catch-up window, unless the previous run is still going; the ones
 * before it were missed (the app was not running, or the computer slept) and are only recorded.
 */
export function decideDue(task: Pick<ScheduledTask, 'id' | 'enabled' | 'schedule' | 'catchUpMinutes'>, since: number, now: number, previousRunning: boolean): DueDecision {
  if (!task.enabled || now <= since) return { run: null, skipped: [] }
  // Past a week back, nothing is run; only that week is looked at, so a long sleep stays cheap.
  const from = Math.max(since, now - SCHEDULED_CATCH_UP_MS)
  // Every time of that week, also of a task due every minute (with an hour to spare for a clock change):
  // cut short, the latest would not be the latest.
  const due = dueBetween(task.schedule, from, now, SCHEDULED_CATCH_UP_MAX_MINUTES + 60)
  if (!due.length) return { run: null, skipped: [] }
  const latest = due[due.length - 1]!
  const inTime = !pastCatchUp(task, latest, now)
  const missed = inTime ? due.slice(0, -1) : due
  const skipped: ScheduledRun[] = missed.slice(-MISSED_LISTED).map((dueAt) => ({ taskId: task.id, dueAt, at: now, status: 'skipped-missed' }))
  if (missed.length > MISSED_LISTED) skipped[0]!.detail = `${missed.length - MISSED_LISTED + 1} times missed up to this one`
  if (!inTime) return { run: null, skipped }
  if (previousRunning) {
    skipped.push({ taskId: task.id, dueAt: latest, at: now, status: 'skipped-running' })
    return { run: null, skipped }
  }
  return { run: latest, skipped }
}

/** How long after a try to reach a machine a run waits for the next: soon at first, then seldom, as for one that is turned off. */
export function apartTryAfterMs(since: number, triedAt: number): number {
  return (triedAt - since < 60 * 60_000 ? 5 : 30) * 60_000
}

/** Whether a run that has waited since it was due is past the time it is to be caught up with. */
export function pastCatchUp(task: Pick<ScheduledTask, 'catchUpMinutes'>, dueAt: number, now: number): boolean {
  return now - dueAt > (task.catchUpMinutes ?? SCHEDULED_CATCH_UP_MAX_MINUTES) * 60_000
}

/** The last line a command wrote, without colors and cut short; empty when it wrote none. */
export function lastLine(output: string): string {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
  const line = plain.split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).at(-1) ?? ''
  return line.length > 200 ? `${line.slice(0, 200)}…` : line
}

/** Why a machine could not be reached, short enough for one line: the last ssh said, with no key in it. */
export const whyUnreachedLine = (message: string): string => lastLine(withoutApiKeys(message))

export function cleanCatchUpMinutes(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SCHEDULED_CATCH_UP_MAX_MINUTES
    ? value
    : undefined
}

/** A task's check as saved or typed: one line, trimmed; undefined when nothing is left. */
export function cleanPrecheck(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const line = value.replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, SCHEDULED_PRECHECK_MAX)
  return line || undefined
}

/** A task's runs with these added, newest last, keeping only the latest SCHEDULED_RUNS_KEPT. The last one that started is always among them: its session may still be going, which the later ones were skipped for. */
export function addRuns(runs: readonly ScheduledRun[], added: readonly ScheduledRun[]): ScheduledRun[] {
  const all = [...runs, ...added]
  if (all.length <= SCHEDULED_RUNS_KEPT) return all
  const kept = all.slice(-SCHEDULED_RUNS_KEPT)
  const started = kept.some((r) => r.status === 'started') ? undefined : all.findLast((r) => r.status === 'started')
  return started ? [started, ...kept.slice(1)] : kept
}

/** A task's pull request trigger as kept, or undefined when it is not one. */
export function cleanPullRequestTrigger(value: unknown): ScheduledTask['pullRequest'] {
  const v = value as { number?: unknown; signals?: unknown } | null
  if (!v || typeof v !== 'object' || !Number.isSafeInteger(v.number) || (v.number as number) <= 0) return undefined
  const signals = (Array.isArray(v.signals) ? v.signals : []).filter((s): s is PullRequestSignal => (PULL_REQUEST_SIGNALS as readonly string[]).includes(s as string))
  return { number: v.number as number, ...(signals.length ? { signals } : {}) }
}

// The keys of a task this version reads: the others are kept as they were (see unknownKeys). Held to
// the type: one missing fails to compile.
const TASK_KEY_LIST = ['id', 'name', 'enabled', 'schedule', 'vendor', 'cwd', 'prompt', 'launch', 'account', 'worktree', 'worktreeFrom', 'background', 'botId', 'reuseSession', 'continueSessionId', 'precheck', 'catchUpMinutes', 'pullRequest', 'chat', 'createdAt'] as const satisfies readonly (keyof ScheduledTask)[]
const everyTaskKey: Exclude<keyof ScheduledTask, (typeof TASK_KEY_LIST)[number]> extends never ? true : never = true
void everyTaskKey
const TASK_KEYS: ReadonlySet<string> = new Set(TASK_KEY_LIST)

/** Whether a task runs a command with no session shown for it: in the background, or its check before a run. */
export function runsUnseenCommand(task: Pick<ScheduledTask, 'vendor' | 'background' | 'precheck' | 'schedule' | 'pullRequest'>): boolean {
  return (task.vendor === 'shell' && task.background === true) || (!!task.precheck?.trim() && (task.schedule.kind !== 'manual' || !!task.pullRequest))
}

function parseChat(value: unknown): (ScheduledChat & { folder?: string }) | undefined {
  const c = value as Record<string, unknown> | null
  if (!c || typeof c !== 'object' || typeof c.sessionId !== 'string' || !c.sessionId) return undefined
  return {
    sessionId: c.sessionId,
    ...(typeof c.until === 'number' && Number.isFinite(c.until) ? { until: c.until } : {}),
    ...(typeof c.level === 'number' && Number.isFinite(c.level) ? { level: c.level } : {}),
    ...(CHAT_PAUSES.includes(c.paused) ? { paused: c.paused as ChatPause } : {}),
    ...(typeof c.folder === 'string' && c.folder ? { folder: c.folder } : {}),
  }
}

/**
 * A task as it is saved. One of a chat has its folder within `chat`: a version that knows of no such
 * task then reads none, and keeps it as it is, rather than starting new sessions for it.
 */
export function taskToSave(task: ScheduledTask): unknown {
  if (!task.chat) return task
  const { cwd, ...rest } = task
  return { ...rest, chat: { ...task.chat, folder: cwd } }
}

/** A task as saved or as the page gave it, checked; null when it is not one. */
export function parseTask(value: unknown): ScheduledTask | null {
  const t = value as Record<string, unknown> | null
  if (!t || typeof t !== 'object') return null
  const schedule = parseSchedule(t.schedule)
  if (!schedule || typeof t.id !== 'string' || !/^[\w-]{1,64}$/.test(t.id)) return null
  const { folder, ...chat } = parseChat(t.chat) ?? {}
  const ofChat = t.vendor !== 'shell' && 'sessionId' in chat ? (chat as ScheduledChat) : undefined
  // One of a chat this version cannot tell is not one of no chat.
  if (t.chat !== undefined && !ofChat) return null
  const cwd = typeof t.cwd === 'string' && t.cwd ? t.cwd : ofChat && folder
  if (typeof t.vendor !== 'string' || !cwd || typeof t.prompt !== 'string' || !t.prompt.trim()) return null
  const botId = !ofChat && typeof t.botId === 'string' && /^[\w-]{1,64}$/.test(t.botId) && t.vendor !== 'shell' ? t.botId : undefined
  const launch = t.vendor === 'shell' || botId || ofChat ? undefined : cleanLaunchOptions(t.launch)
  const account = botId || ofChat || !isHere(cwd) || !hasAccounts(t.vendor as VendorId) ? undefined : cleanAccount(t.account)
  const catchUpMinutes = cleanCatchUpMinutes(t.catchUpMinutes)
  const pullRequest = cleanPullRequestTrigger(t.pullRequest)
  return {
    // What a newer version saved that this one does not know is kept, for going back to it.
    ...unknownKeys(t, TASK_KEYS),
    id: t.id,
    name: typeof t.name === 'string' && t.name.trim() ? t.name.trim().slice(0, 120) : t.prompt.trim().slice(0, 60),
    enabled: t.enabled !== false,
    schedule,
    vendor: t.vendor as ScheduledTask['vendor'],
    cwd,
    prompt: t.prompt.slice(0, 20_000),
    ...(launch ? { launch } : {}),
    ...(account ? { account } : {}),
    ...(botId ? { botId } : {}),
    ...(t.worktree === true && t.background !== true && !botId && !ofChat ? { worktree: true } : {}),
    ...(t.background === true && t.vendor === 'shell' ? { background: true } : {}),
    ...(t.reuseSession === true && t.vendor !== 'shell' && t.worktree !== true && !botId && !ofChat ? { reuseSession: true } : {}),
    ...(!ofChat && cleanPrecheck(t.precheck) ? { precheck: cleanPrecheck(t.precheck) } : {}),
    ...(catchUpMinutes !== undefined ? { catchUpMinutes } : {}),
    ...(pullRequest && t.vendor !== 'shell' && !ofChat ? { pullRequest } : {}),
    ...(ofChat ? { chat: ofChat } : {}),
    createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
  }
}
