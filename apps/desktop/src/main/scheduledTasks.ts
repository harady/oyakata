// Scheduled tasks, run by the app while it runs (its window may be closed: it keeps running by its
// icon). When each is due and what to do with missed times is core's (scheduled.ts); here the tasks
// and their runs are kept in the data folder, and looked at when the next of them comes due (one
// timer, none with no task to run) and when the computer wakes; each run is started through
// `start` (a window's page starts the session).

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { addRuns, apartTryAfterMs, isHere, isOnMachine, lastLine, machineKey, decideDue, nextDue, parseTask, parsePlace, pastCatchUp, quoteShellArg, sessionEnv, taskToSave, unknownKeys, type ChatPause, type ScheduledChat, type ScheduledRun, type ScheduledTask } from '@oyakata/core'
import type { WaitingTask } from './pullRequestWatches.ts'
import { withDeadline } from '../shared/childEnd'
import { botFolderNow } from './botFolders'
import { isDiskFull, readJsonKeepingUnreadable, writeFileInPlaceSync, writeWaits } from './fileInPlace'
import { runHidden } from './hiddenRun'

/** What starting a run gave: the session it started, or why it did not (`inUse`: the bot's work conversation to be replaced is in use, so it was left as it is). */
export type ScheduledStart = { ok: true; sessionId: string; sent?: boolean } | { ok: false; error: string; inUse?: true }

/** How the chat a task goes on in is now: `free` also while it is at work (the prompt waits for it, see holdTaskPrompt) or its agent has ended. */
export type ChatNow = 'free' | 'limit' | Exclude<ChatPause, 'over'>

const SAVED_KEYS: ReadonlySet<string> = new Set(['tasks', 'runs', 'checkedAt', 'waiting', 'apart', 'news', 'orphans'] satisfies (keyof Saved)[])

interface Saved {
  tasks: ScheduledTask[]
  runs: Record<string, ScheduledRun[]>
  /** When each task was last looked at: what was due since then is what is due now. */
  checkedAt: Record<string, number>
  /** Runs due that wait for one at work to end (the time each was due): kept, so a restart does not lose them. */
  waiting: Record<string, number>
  /** Those of `waiting` and `news` whose machine could not be reached: since when, and when it was last tried. */
  apart?: Record<string, { since: number; triedAt: number }>
  /** Tasks with news of their pull request to run for once their machine is reached: when the latest of it came. The pull request's watch holds the news itself, all of it (see pullRequestWatches.ts). */
  news?: Record<string, number>
  /** Sessions of removed tasks' scheduled runs (when each started), counted while they are at work. */
  orphans?: Record<string, number>
}

/** How long a task's check may take: it is meant to be a cheap look, not work. */
const PRECHECK_MS = 30_000
/** How many scheduled runs may be at work at once: the rest wait, and start in turn as these end. */
export const MAX_RUNNING = 2
/** A run just started counts as at work for this long, before its agent says it is (its prompt is given a moment after). */
const SETTLE_MS = 10_000
/**
 * How often the waiting runs are looked at while some wait (a run ending is not told to this file).
 * Tests give a shorter time (OYAKATA_SCHEDULED_WAITING_LOOK_MS).
 */
const WAITING_LOOK_MS = Number(process.env.OYAKATA_SCHEDULED_WAITING_LOOK_MS) > 0 ? Number(process.env.OYAKATA_SCHEDULED_WAITING_LOOK_MS) : 30_000
/** How long until a machine that could not be reached is tried again (see apartTryAfterMs). Tests give a shorter time. */
const tryAfterMs = (a: { since: number; triedAt: number }): number => Number(process.env.OYAKATA_SCHEDULED_APART_TRY_MS) || apartTryAfterMs(a.since, a.triedAt)
/** A machine reached is taken as reached for this long: a run that waits longer for its turn has it reached again. */
const REACHED_MS = 60_000
/** The longest the timer is set for: a clock changed meanwhile is caught up with by then. */
const LONGEST_WAIT_MS = 6 * 60 * 60_000
let file = ''
let saved: Saved = { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
/**
 * What the file holds that this version cannot read: tasks of a kind a newer version added (a
 * schedule it does not know), and other keys of the file. Written back as they were, with their
 * runs, for going back to that version.
 */
let notRead: { tasks: unknown[]; keys: Record<string, unknown>; pending?: Pick<Saved, 'waiting' | 'news' | 'apart'> } = { tasks: [], keys: {} }
let startRun: (task: ScheduledTask, replacedSeen?: number) => Promise<ScheduledStart> = async () => ({ ok: false, error: 'Not ready' })
let isWorking: (sessionId: string) => boolean = () => false
/** Whether a session waits for the person to trust its folder: its run is not over, but nothing of it runs. */
let waitsForTrust: (sessionId: string) => boolean = () => false
/** Whether a run's session is still at it, so the task's next run is not started beside it. */
const isGoingOn = (sessionId: string) => isWorking(sessionId) || waitsForTrust(sessionId)
/** Gives a bot a task's prompt, as what came in for it (`run`: the run it is, see botRunFailed); false when there is no such bot. */
let giveBot: (botId: string, taskName: string, prompt: string, run: { taskId: string; at: number }) => boolean = () => false
export interface ChatParts {
  now(chat: ScheduledChat): ChatNow | Promise<ChatNow>
  /** The folder the chat is in now. */
  folder(chat: ScheduledChat): string | undefined
  /** Whether a prompt of this task waits for its chat. */
  held(taskId: string): boolean
  /** Whether the session a task goes on in (reuseSession) may do more now than the task itself would start with. */
  looser?(sessionId: string, task: ScheduledTask): boolean | Promise<boolean>
}
const NO_CHATS: ChatParts = { now: () => 'gone', folder: () => undefined, held: () => false, looser: () => false }

/** What a run of a task that goes on in its session says when it does not, that session being looser now (as a chat's pause says it). */
export const REUSED_LOOSER = 'Paused: its session may do more now than this task starts with'
let chats = NO_CHATS
let changed: () => void = () => {}
/** Takes back what a task has waiting for the session it goes on in (see holdTaskPrompt); the sessions it was for. */
let dropPrompts: (taskId: string) => readonly string[] = () => []
/** Prompts said not to be sent before the runs were read, as the app starts (see taskPromptNotSent); null once they are. */
let notSentEarly: Parameters<typeof taskPromptNotSent>[] | null = []
/** Told when a task that waited for a pull request no longer does (removed, or changed to another pull request). */
let triggerDropped: (taskId: string) => void = () => {}
/** Told, once a look, which tasks came due while the app was not running or the computer slept and are not run for it. */
let tellMissed: (tasks: readonly ScheduledTask[]) => void = () => {}
let timer: ReturnType<typeof setTimeout> | null = null
let looking = false
/** Background runs at work (their tasks): there is no session to ask. */
const backgroundRunning = new Set<string>()
/** Tasks a run is being started for (its check, then its session): at work already, though no run of them is recorded yet. */
const starting = new Set<string>()
/** Tasks whose machine is being reached now, and those whose machine was (when). */
const reaching = new Set<string>()
const reachedAt = new Map<string, number>()
/** The news a task waits to run for, as last given (to tell newer news from the same given again), and why a task's machine refuses its run now. */
const newsText = new Map<string, { text: string; restored?: boolean; expired?: boolean }>()
const refusedNews = new Map<string, string>()
/** What the tasks in folders on other machines need of the app. */
export interface FarTaskParts {
  /** Asks for a task's folder there: null when a run can start in it, else why not (`apart`: it may another time). */
  reach: (task: ScheduledTask) => Promise<{ why: string; apart: boolean } | null>
  /** Whether its machine is connected now: one reached a moment ago may be gone again, and what works there is not known then. */
  connected: (task: ScheduledTask) => boolean
  /** Why nothing is started there though the folder was reached: the person does not trust it now. Null when they do. */
  untrusted: (task: ScheduledTask) => string | null
  /** How often another machine had answered to its machine's name (see timesReplaced): read with `untrusted`, its run starts on that one only. */
  replacedSeen: (task: ScheduledTask) => number | undefined
  /** Ends the agent of the run before that was left at work there and is not taken up again (see leftAtWork in farTasks.ts), as the next run starts. */
  endLeft: (task: ScheduledTask, sessionId: string) => Promise<void>
  /** Told of a task whose run, due at `dueAt`, starts to wait for its machine. */
  waits: (task: ScheduledTask, dueAt: number) => void
  /** Told of a task whose run waited for its machine until it was too late to start it. */
  expired: (task: ScheduledTask) => void
  /** Told of a task whose run was not started for `untrusted`: once, till one starts again. */
  stopped: (task: ScheduledTask) => void
  /** A machine was reached, or refused a run: the news held for its tasks is to be given again now. */
  giveNews: () => void
}
const NO_FAR: FarTaskParts = { reach: async () => null, connected: () => true, untrusted: () => null, replacedSeen: () => undefined, endLeft: async () => {}, waits: () => {}, expired: () => {}, stopped: () => {}, giveNews: () => {} }
let far = NO_FAR
/** The app is quitting: no run is started, and one whose check or command is cut short by it is not recorded. */
let stopping = false
/** What the look going on found due, and the run it is at now (its check, or its start). */
let dueNow = new Map<string, number>()
let runningNow: { taskId: string; dueAt: number } | null = null
/** The longest a background run may take before it is stopped. */
const BACKGROUND_MS = 60 * 60_000

function load(dataDir: string): Saved {
  try {
    const raw = (readJsonKeepingUnreadable(file) ?? {}) as Partial<Saved>
    const all: unknown[] = Array.isArray(raw.tasks) ? raw.tasks : []
    const tasks = all.flatMap((t) => {
      const task = parseTask(t)
      if (!task) return []
      // A bot's task looks (its check before each run) in the bot's folder, which may have come here with the data.
      return [task.botId ? { ...task, cwd: botFolderNow(task.cwd, join(dataDir, 'bots')) } : task]
    })
    // Only one with an ID: one with none is no task of any version's.
    // One of an ID a task read has is not kept: it would be written back beside it.
    const read = new Set(tasks.map((t) => t.id))
    const others = all.filter((t) => !parseTask(t) && typeof (t as { id?: unknown } | null)?.id === 'string' && !read.has((t as { id: string }).id))
    const unread = new Set(others.map((t) => (t as { id: string }).id))
    const ids = new Set([...read, ...unread])
    const keep = <T>(map: Record<string, T> | undefined, wanted: Set<string>): Record<string, T> =>
      map && typeof map === 'object' ? Object.fromEntries(Object.entries(map).filter(([id]) => wanted.has(id))) : {}
    // Do not let the scheduler consume a pending run whose task only a newer version can read.
    notRead = { tasks: others, keys: unknownKeys(raw, SAVED_KEYS) }
    if (unread.size) notRead.pending = { waiting: keep(raw.waiting, unread), news: keep(raw.news, unread), apart: keep(raw.apart, unread) }
    const waiting = keep(raw.waiting, read)
    // Only of a run that waits: an earlier version, which keeps `apart` unread, may have started or dropped it since.
    const news = Object.fromEntries(Object.entries(keep(raw.news, read)).filter(([id]) => tasks.some((t) => t.id === id && t.enabled && t.pullRequest)))
    const apart = Object.fromEntries(Object.entries(keep(raw.apart, read)).filter(([id]) => waiting[id] !== undefined || news[id] !== undefined))
    return { tasks, runs: keep(raw.runs, ids), checkedAt: keep(raw.checkedAt, ids), waiting, apart, news, orphans: raw.orphans && typeof raw.orphans === 'object' ? (raw.orphans as Record<string, number>) : {} }
  } catch {
    return { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
  }
}

function writeTasks(state: Saved, retry = true): void {
  const { pending } = notRead
  writeFileInPlaceSync(file, JSON.stringify({
    ...notRead.keys, ...state, tasks: [...state.tasks.map(taskToSave), ...notRead.tasks],
    ...(pending && {
      waiting: { ...pending.waiting, ...state.waiting },
      news: { ...pending.news, ...state.news },
      apart: { ...pending.apart, ...state.apart },
    }),
  }), { retry })
}

function save(): void {
  try {
    writeTasks(saved)
  } catch (err) {
    console.warn('Oyakata could not save the scheduled tasks:', err)
  }
  setTimer()
  changed()
}

/**
 * Starts looking after the scheduled tasks kept in `dataDir`. `start` starts a run's session;
 * `working` says whether a session's agent is still at work (a run still going); `onChange` is told
 * when the tasks or their runs change; `waits` says whether a session waits for its folder to be trusted;
 * `missed` is told of the tasks whose time passed with no run for it. `drop` takes back a prompt still waiting for its session;
 * `inChats` tells of the chats some go on in; `farParts` has what those on other machines need.
 */
export function startScheduledTasks(dataDir: string, start: typeof startRun, working: typeof isWorking, onChange: () => void, give: typeof giveBot = () => false, dropped: typeof triggerDropped = () => {}, waits: typeof waitsForTrust = () => false, missed: typeof tellMissed = () => {}, drop: typeof dropPrompts = () => [], inChats: ChatParts = NO_CHATS, farParts: FarTaskParts = NO_FAR): void {
  file = join(dataDir, 'scheduled-tasks.json')
  notRead = { tasks: [], keys: {} }
  saved = existsSync(file) ? load(dataDir) : { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
  stopping = false
  startRun = start
  isWorking = working
  waitsForTrust = waits
  tellMissed = missed
  dropPrompts = drop
  chats = inChats
  changed = onChange
  giveBot = give
  triggerDropped = dropped
  far = farParts
  reachedAt.clear()
  newsText.clear()
  refusedNews.clear()
  expiredTold.clear()
  tryApartNow()
  const early = notSentEarly ?? []
  notSentEarly = null
  for (const one of early) taskPromptNotSent(...one)
  // Back from sleep: what came due meanwhile is looked at at once.
  // (Loaded when asked, so this file can be run by a test outside the app.)
  void import('electron').then((e) => e.powerMonitor?.on('resume', () => (tryApartNow(), void lookNow(), giveHeldNews())), () => {})
  void lookNow()
}

/**
 * Starts no more runs (the app quitting), before the commands it runs are stopped. A look going on
 * is cut short, and saved now, as the app may go before it ends: what it started is kept, and what
 * it did not start comes due again at the next start, caught up with or not as after any time closed.
 */
export function stopScheduledTasks(): void {
  if (stopping) return
  stopping = true
  if (timer) clearTimeout(timer)
  timer = null
  if (!looking || !saved.tasks.length) return
  for (const [taskId, dueAt] of dueNow) if (saved.waiting[taskId] === dueAt) dueAgain(taskId, dueAt)
  if (runningNow) dueAgain(runningNow.taskId, runningNow.dueAt)
  save()
}

/** Whether a run is being started, waits for its turn, or is due within `ms`. One that waits for its machine does not count. */
export function scheduledRunsNear(now: number, ms: number): boolean {
  if (looking || starting.size || backgroundRunning.size || Object.keys({ ...saved.waiting, ...saved.news }).some((id) => !saved.apart?.[id])) return true
  return saved.tasks.some((task) => {
    const due = task.enabled ? nextDue(task.schedule, Math.max(saved.checkedAt[task.id] ?? task.createdAt, now - 60_000)) : null
    return due !== null && due - now <= ms
  })
}

/** Sets the one timer for the next time a task comes due; none when no task is to run. */
function setTimer(now = Date.now()): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!file || stopping) return
  let next = Infinity
  const someWait = Object.keys(saved.waiting).some((id) => !saved.apart?.[id])
  if (someWait) next = now + WAITING_LOOK_MS
  // One whose machine is being reached is looked at when that ends.
  // One with only news waits for the next look at its pull request.
  for (const [id, a] of Object.entries(saved.apart ?? {})) if (!reaching.has(id) && saved.waiting[id] !== undefined) next = Math.min(next, a.triedAt + tryAfterMs(a))
  for (const task of saved.tasks) {
    if (!task.enabled) continue
    const due = nextDue(task.schedule, Math.max(saved.checkedAt[task.id] ?? task.createdAt, now - 60_000))
    if (due !== null && due < next) next = due
  }
  if (next === Infinity) return
  // A few seconds into the minute it is due, so the minute has begun by the clock read then.
  timer = setTimeout(() => void lookNow(), Math.min(Math.max(someWait && next === now + WAITING_LOOK_MS ? WAITING_LOOK_MS : next - now + 2_000, 1_000), LONGEST_WAIT_MS))
  timer.unref()
}

/** Looks at every task: records what was skipped, and starts what is due. */
export async function lookNow(now = Date.now()): Promise<void> {
  if (looking || !file || stopping) return
  looking = true
  dueNow = new Map()
  const missed: ScheduledTask[] = []
  try {
    for (const task of saved.tasks) {
      const since = saved.checkedAt[task.id] ?? task.createdAt
      if (task.chat && task.enabled && now >= (task.chat.until ?? Infinity)) pauseChat(task.id, 'over')
      if (!saved.tasks.some((t) => t.id === task.id && t.enabled)) {
        saved.checkedAt[task.id] = Math.max(since, now)
        continue
      }
      const decision = decideDue(task, since, now, goingOn(task))
      // Never back: a clock set back does not make the times since then due again.
      saved.checkedAt[task.id] = Math.max(since, now)
      // The one that waits for its machine gives way to a later one, and does not wait past its time.
      const held = saved.apart?.[task.id] && saved.waiting[task.id]
      if (held !== undefined && (decision.run !== null || pastCatchUp(task, held, now))) {
        saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [{ taskId: task.id, dueAt: held, at: now, status: 'skipped-apart', detail: parsePlace(task.cwd)?.machine?.name }])
        if (decision.run === null) {
          notWaiting(task.id)
          tellExpired(task)
        }
        // It is due: its machine is tried again, but not at every turn of a task due every minute.
        else if (now - saved.apart![task.id]!.triedAt >= apartTryAfterMs(0, 0)) saved.apart![task.id]!.triedAt = 0
      }
      if (decision.skipped.length) saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], decision.skipped)
      // One that runs now for the latest time makes up for those before it; one skipped for a run still going is at work.
      if (decision.skipped.at(-1)?.status === 'skipped-missed' && decision.run === null) missed.push(task)
      // Its latest due time replaces an older one still waiting.
      if (decision.run !== null) {
        saved.waiting[task.id] = decision.run
        dueNow.set(task.id, decision.run)
      }
    }
    await startWaiting()
    // With no task, nothing is written (nor is any timer set).
    if (saved.tasks.length) save()
    // Saved first: what was told of is not looked at again at the next start.
    if (missed.length && !stopping) tellMissed(missed)
  } finally {
    looking = false
  }
}

/** A run not started as the app quits: its task is looked at from just before it was due, at the next start. */
function dueAgain(taskId: string, dueAt: number): void {
  notWaiting(taskId)
  saved.checkedAt[taskId] = dueAt - 1
}

function notWaiting(taskId: string): void {
  delete saved.waiting[taskId]
  if (saved.apart && saved.news?.[taskId] === undefined) delete saved.apart[taskId]
}

/** A task has no news to run for any more: it ran, it was let go, or nothing waits for it. */
function noNews(taskId: string): void {
  newsText.delete(taskId)
  refusedNews.delete(taskId)
  if (saved.news) delete saved.news[taskId]
  if (saved.apart && saved.waiting[taskId] === undefined) delete saved.apart[taskId]
}

const giveHeldNews = (): void => {
  if (!stopping && Object.keys(saved.news ?? {}).length) far.giveNews()
}

/** The runs that wait for a machine try it at the next look, whenever it was last tried. */
function tryApartNow(machine?: string): boolean {
  let some = false
  for (const task of saved.tasks) {
    const a = saved.apart?.[task.id]
    if (!a || (machine !== undefined && !isOnMachine(task.cwd, machine))) continue
    a.triedAt = 0
    some = true
  }
  return some
}

/** `machine` (its machineKey) was reached for something else: what waits for it starts now. */
export function scheduledMachineReached(machine: string): void {
  // Reached by a try of these runs themselves: what it finds is said when it ends.
  if ([...reaching].some((id) => saved.tasks.some((t) => t.id === id && isOnMachine(t.cwd, machine)))) return
  if (!tryApartNow(machine) || stopping) return
  void lookNow()
  setTimer()
  giveHeldNews()
}

const untrustedNow = (task: ScheduledTask): { why: string } | null => {
  const why = far.untrusted(task)
  return why === null ? null : { why }
}

/** Nobody may be there to see that a task no longer runs: they are told, but not again at each run after it. */
function tellStopped(task: ScheduledTask, why: string): void {
  if (why === far.untrusted(task) && saved.runs[task.id]?.at(-1)?.detail !== why) far.stopped(task)
}

/** When it was last said of a task that its run had waited too long: through one night, the runs after it are not said again. */
const expiredTold = new Map<string, number>()
const EXPIRED_AGAIN_MS = 12 * 60 * 60_000
const expiredLately = (id: string): boolean => Date.now() - (expiredTold.get(id) ?? 0) < EXPIRED_AGAIN_MS
function tellExpired(task: ScheduledTask): void {
  if (expiredLately(task.id)) return
  expiredTold.set(task.id, Date.now())
  far.expired(task)
}

const reachedLately = (task: ScheduledTask): boolean => Date.now() - (reachedAt.get(task.id) ?? 0) < REACHED_MS && far.connected(task)

/**
 * Reaches the machines of the waiting runs that are on one, each by itself: one that does not
 * answer holds up no other run. A run waits on when its machine cannot be reached, and starts at the
 * look after it was.
 */
function reachForWaiting(): void {
  for (const id of Object.keys(saved.waiting)) {
    const task = saved.tasks.find((t) => t.id === id)
    if (task) reachFor(task)
  }
}

/** Reaches the machine of a task that waits for it, unless it is here, was reached lately, or was tried not long ago. */
function reachFor(task: ScheduledTask): void {
  const { id } = task
  if (isHere(task.cwd) || reaching.has(id) || starting.has(id) || reachedLately(task)) return
  const before = saved.apart?.[id]
  if (before && Date.now() < before.triedAt + tryAfterMs(before)) return
  reaching.add(id)
  void far.reach(task).catch((err: unknown) => ({ why: err instanceof Error ? err.message : String(err), apart: true })).then((no) => {
    reaching.delete(id)
    const dueAt = saved.waiting[id]
    const news = saved.news?.[id]
    // Dropped meanwhile (paused, removed or changed).
    if (stopping || (dueAt ?? news) === undefined || !saved.tasks.includes(task)) return void setTimer()
    if (no?.apart) {
      const now = Date.now()
      const held = newsText.get(id)
      if (held) held.restored = false
      // Told once, however long it waits, and though a later run takes its place meanwhile.
      if (!saved.apart?.[id] && !expiredLately(id)) far.waits(task, (dueAt ?? news)!)
      saved.apart = { ...saved.apart, [id]: { since: saved.apart?.[id]?.since ?? now, triedAt: now } }
    } else {
      if (saved.apart) delete saved.apart[id]
      if (no) {
        // Its news is let go as it is given again (see wakeTaskForPullRequest).
        if (news !== undefined) refusedNews.set(id, no.why)
        if (dueAt !== undefined) {
          tellStopped(task, no.why)
          delete saved.waiting[id]
          saved.runs[id] = addRuns(saved.runs[id] ?? [], [{ taskId: id, dueAt, at: Date.now(), status: 'failed', detail: no.why }])
        }
      } else {
        const now = Date.now()
        // Only time waiting for a machine counts here. A connected task may have waited for a free slot.
        if (before && dueAt !== undefined && pastCatchUp(task, dueAt, now)) {
          notWaiting(id)
          saved.runs[id] = addRuns(saved.runs[id] ?? [], [{ taskId: id, dueAt, at: now, status: 'skipped-apart', detail: parsePlace(task.cwd)?.machine?.name }])
          tellExpired(task)
        }
        // The watch gives the news again after this, possibly with newer news.
        const held = newsText.get(id)
        if (before && held && !held.restored && news !== undefined && pastCatchUp(task, news, now)) held.expired = true
        refusedNews.delete(id)
        reachedAt.set(id, now)
        // The others on that machine need not wait for their next try.
        tryApartNow(machineKey(task.cwd)!)
      }
    }
    save()
    if (!no) void lookNow()
    if (!no?.apart) giveHeldNews()
  })
}

/** Pauses a task whose chat it cannot go on in, saying why; what waited for the chat is let go. */
function pauseChat(taskId: string, why: ChatPause): void {
  saved.tasks = saved.tasks.map((t) => (t.id === taskId && t.chat ? { ...t, enabled: false, chat: { ...t.chat, paused: why } } : t))
  notWaiting(taskId)
  cancelWaitingPrompt(taskId)
}

/** How many tasks have a run still at work. One in a chat is not counted: what the chat is at may be the person's. */
function runningCount(): number {
  const orphans = Object.entries(saved.orphans ?? {}).filter(([id, at]) => Date.now() - at < SETTLE_MS || isWorking(id)).length
  return orphans + saved.tasks.filter((t) => {
    if (t.chat) return false
    // The latest run the schedule started: one started by hand is not counted.
    const last = saved.runs[t.id]?.findLast((r) => r.status === 'started' && !!r.sessionId && !r.manual)
    return !!last?.sessionId && (Date.now() - last.at < SETTLE_MS || isWorking(last.sessionId))
  }).length
}

/** Starts the waiting runs, oldest first, while fewer than MAX_RUNNING are at work. */
async function startWaiting(): Promise<void> {
  // Those of removed tasks that have ended are no longer kept.
  if (saved.orphans) saved.orphans = Object.fromEntries(Object.entries(saved.orphans).filter(([id, at]) => Date.now() - at < SETTLE_MS || isWorking(id)))
  reachForWaiting()
  /** Here, gone, or on a machine that was reached. */
  const ready = (id: string): boolean => {
    const task = saved.tasks.find((t) => t.id === id)
    return !task || isHere(task.cwd) || reachedLately(task)
  }
  while (runningCount() < MAX_RUNNING) {
    // The one that was due first, not the first one listed.
    const next = Object.entries(saved.waiting).filter(([id]) => !starting.has(id) && ready(id)).sort((a, b) => a[1] - b[1])[0]
    if (!next || stopping) return
    notWaiting(next[0])
    // Removed or paused while it waited.
    const task = saved.tasks.find((t) => t.id === next[0])
    // Run by hand, or for its pull request, while it waited: not started beside that run.
    // One this look found due is not asked about again: the run before it was looked at then (see decideDue).
    if (task?.enabled && dueNow.get(task.id) !== next[1] && (goingOn(task) || justStarted(task))) {
      saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [{ taskId: task.id, dueAt: next[1], at: Date.now(), status: 'skipped-running' }])
      continue
    }
    runningNow = { taskId: next[0], dueAt: next[1] }
    try {
      if (task?.enabled) await run(task, next[1], true)
    } finally {
      runningNow = null
    }
  }
}

/**
 * A line of the user's own as a command line. Elsewhere it is run as the shell's own command (`exec`),
 * which would end a line of several commands after the first: so it is given to a shell as one argument.
 */
function shellLine(line: string): string {
  return process.platform === 'win32' ? line : `/bin/sh -c ${quoteShellArg(line, process.platform)}`
}

/**
 * Starts a shell task's command with no session. It is recorded when it ends: completed (with the
 * last line it wrote) or failed (how it ended, and that line). Returns at once, with what is shown
 * for the start.
 */
function runInBackground(task: ScheduledTask, dueAt: number, manual: boolean): ScheduledRun {
  backgroundRunning.add(task.id)
  let tail = ''
  const child = runHidden(shellLine(task.prompt), { cwd: task.cwd, env: { ...sessionEnv(process.env), NO_COLOR: '1' }, asInTerminal: true })
  const deadline = withDeadline(BACKGROUND_MS, () => child.kill())
  child.onData((chunk) => {
    tail = (tail + chunk.toString('utf8')).slice(-4000)
  })
  child.onExit((code) => {
    deadline.cancel()
    backgroundRunning.delete(task.id)
    if (stopping) return
    const last = lastLine(tail)
    const how = deadline.timedOut() ? `did not end in ${BACKGROUND_MS / 60_000} minutes` : code === null ? 'could not start' : code === 0 ? null : `exit code ${code}`
    const record: ScheduledRun = how === null
      ? { taskId: task.id, dueAt, at: Date.now(), status: 'completed', ...(last ? { detail: last } : {}), ...(manual ? { manual: true } : {}) }
      : { taskId: task.id, dueAt, at: Date.now(), status: 'failed', detail: last ? `${how}: ${last}` : how, ...(manual ? { manual: true } : {}) }
    // Removed while it ran: its record has nowhere to go.
    if (saved.tasks.some((x) => x.id === task.id)) {
      saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [record])
      save()
    }
  })
  return { taskId: task.id, dueAt, at: Date.now(), status: 'started', ...(manual ? { manual: true } : {}) }
}

/**
 * Runs a task's check in its folder, in the user's shell (it is what the user wrote for the task):
 * null when it passed, else how it ended. Its output is not kept.
 */
function checkFailure(task: ScheduledTask): Promise<string | null> {
  if (!task.precheck) return Promise.resolve(null)
  return new Promise((resolve) => {
    const check = runHidden(shellLine(task.precheck!), { cwd: task.cwd, env: { ...sessionEnv(process.env), NO_COLOR: '1' }, asInTerminal: true })
    const deadline = withDeadline(PRECHECK_MS, () => check.kill())
    check.onData(() => {})
    check.onExit((code) => {
      deadline.cancel()
      resolve(deadline.timedOut() ? `did not end in ${PRECHECK_MS / 1000} seconds` : code === 0 ? null : code === null ? 'could not start' : `exit code ${code}`)
    })
  })
}

/** The turn a bot was given a task's run in failed: the run is recorded so, with why. */
export function botRunFailed(run: { taskId: string; at: number }, why: string): void {
  const runs = saved.runs[run.taskId]
  if (!runs?.some((r) => isGiven(r, run))) return
  saved.runs[run.taskId] = runs.map((r) => (isGiven(r, run) ? { ...r, status: 'failed', detail: `Given to the bot: ${why}` } : r))
  save()
}

/** The run given to a bot, whether its turn is over or its agent's usage limit stopped it. */
const isGiven = (r: ScheduledRun, run: { at: number }) => r.at === run.at && (r.status === 'completed' || r.status === 'limited')

/**
 * How a run given to a bot stands with its agent's usage limit: stopped by it and to be given again
 * ('limited'), given again and gone through ('completed'), or not given again, as a newer run of the
 * task is ('skipped-limit').
 */
export function botRunAtLimit(run: { taskId: string; at: number }, status: 'limited' | 'completed' | 'skipped-limit'): void {
  const runs = saved.runs[run.taskId]
  if (!runs?.some((r) => isGiven(r, run) && r.status !== status)) return
  saved.runs[run.taskId] = runs.map((r) => {
    if (!isGiven(r, run)) return r
    const { detail, ...rest } = r
    return { ...rest, status, ...(detail && status !== 'skipped-limit' ? { detail } : {}) }
  })
  save()
}

/** The latest run a task started in a session becomes another: its prompt never reached the agent. */
function notSent(taskId: string, sessionId: string, to: Pick<ScheduledRun, 'status' | 'detail'>): void {
  const runs = saved.runs[taskId]
  const at = runs?.findLastIndex((r) => r.status === 'started' && r.sessionId === sessionId) ?? -1
  if (at < 0) return
  saved.runs[taskId] = runs!.map((r, i) => (i === at ? { ...r, detail: undefined, ...to } : r))
  save()
}

/** The person takes back a task's prompt that waits for its session. */
export function cancelWaitingPrompt(taskId: unknown): boolean {
  if (typeof taskId !== 'string') return false
  const dropped = dropPrompts(taskId)
  for (const sessionId of dropped) notSent(taskId, sessionId, { status: 'skipped-canceled' })
  return dropped.length > 0
}

/** A task's prompt will not be sent: the session it waited for stopped first, or (`late`) did not run again in time. */
export function taskPromptNotSent(taskId: string, sessionId: string, late = false): void {
  if (notSentEarly) return void notSentEarly.push([taskId, sessionId, late])
  notSent(taskId, sessionId, { status: 'failed', detail: late ? 'It was not started in time' : 'The session stopped before the prompt could be sent' })
}

/** Runs a task, counted as at work from here until the run is recorded. */
async function run(task: ScheduledTask, dueAt: number, check = false, trigger?: string): Promise<ScheduledRun | null> {
  starting.add(task.id)
  try {
    return await start(task, dueAt, check, trigger)
  } finally {
    starting.delete(task.id)
  }
}

/** `check`: a run the schedule asked for looks at the task's check first; one asked for by hand does not. */
async function start(task: ScheduledTask, dueAt: number, check = false, trigger?: string): Promise<ScheduledRun | null> {
  // Its check and a background run are started here, not by a page that would say it: a folder that is gone is said as it is, not as a command that could not start.
  if (((check && task.precheck) || (task.vendor === 'shell' && task.background)) && !existsSync(task.cwd)) {
    const failed: ScheduledRun = { taskId: task.id, dueAt, at: Date.now(), status: 'failed', detail: `The folder is not there: ${task.cwd}` }
    if (saved.tasks.some((x) => x.id === task.id)) saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [failed])
    return failed
  }
  const failed = check ? await checkFailure(task) : null
  // Removed or paused while its check ran: nothing is started or recorded.
  if (check && !saved.tasks.some((x) => x.id === task.id && x.enabled)) return null
  // Nor when its check was cut short by the app quitting (see stopScheduledTasks).
  if (check && stopping) return null
  if (failed !== null) {
    const skipped: ScheduledRun = { taskId: task.id, dueAt, at: Date.now(), status: 'skipped-check', detail: failed }
    saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [skipped])
    return skipped
  }
  // A task for a bot starts no session: the bot is given the prompt, and wakes as for anything that comes in for it.
  if (task.botId) {
    const at = Date.now()
    const given = giveBot(task.botId, task.name, task.prompt, { taskId: task.id, at })
    const record: ScheduledRun = given
      ? { taskId: task.id, dueAt, at, status: 'completed', detail: trigger ? `Given to the bot: ${trigger}` : 'Given to the bot', ...(check || trigger ? {} : { manual: true }) }
      : { taskId: task.id, dueAt, at, status: 'failed', detail: 'The bot is not there any more' }
    if (saved.tasks.some((x) => x.id === task.id)) saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [record])
    return record
  }
  if (task.chat) {
    const now = await chats.now(task.chat)
    // Removed or paused meanwhile.
    if (!saved.tasks.some((x) => x.id === task.id && (x.enabled || !check))) return null
    if (now === 'limit') {
      const skipped: ScheduledRun = { taskId: task.id, dueAt, at: Date.now(), status: 'skipped-limit', ...(check ? {} : { manual: true }) }
      saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [skipped])
      return skipped
    }
    if (now !== 'free') {
      pauseChat(task.id, now)
      return null
    }
    // The chat may have moved to another folder here since: the task goes with it.
    const cwd = chats.folder(task.chat)
    if (cwd && cwd !== task.cwd) {
      task = { ...task, cwd }
      saved.tasks = saved.tasks.map((t) => (t.id === task.id ? { ...t, cwd } : t))
    }
  }
  // One the schedule asked for had its machine reached before (see reachForWaiting).
  const unreached = isHere(task.cwd) ? null : (reachedLately(task) ? null : await far.reach(task).catch((err: unknown) => ({ why: err instanceof Error ? err.message : String(err) }))) ?? untrustedNow(task)
  const replacedSeen = isHere(task.cwd) ? undefined : far.replacedSeen(task)
  if (unreached) {
    tellStopped(task, unreached.why)
    const record: ScheduledRun = { taskId: task.id, dueAt, at: Date.now(), status: 'failed', detail: unreached.why, ...(check || trigger ? {} : { manual: true }) }
    if (saved.tasks.some((x) => x.id === task.id)) saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [record])
    return record
  }
  // Reached just now, its machine may have said that the run before still works there. News of a pull request is let go by now: it runs.
  if (!isHere(task.cwd) && !task.chat && !trigger && lastGoesOn(task)) {
    const skipped: ScheduledRun = { taskId: task.id, dueAt, at: Date.now(), status: 'skipped-running' }
    saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [skipped])
    return skipped
  }
  // A shell task kept in the background has no session: it is started here, and recorded when it ends.
  if (task.vendor === 'shell' && task.background) return runInBackground(task, dueAt, !check)
  let started: ScheduledStart
  try {
    // Going on in the previous run's session (the page starts a new one when it is gone).
    const previous = task.chat ? task.chat.sessionId : task.reuseSession ? saved.runs[task.id]?.findLast((r) => r.status === 'started' && !!r.sessionId)?.sessionId : undefined
    // Its session may do more now (the person changed its mode since): the prompt is not sent there,
    // as a chat's task pauses then; the person looks first.
    if (!task.chat && previous && (await chats.looser?.(previous, task))) {
      const id = task.id
      // Removed or paused meanwhile.
      if (!saved.tasks.some((x) => x.id === id && (x.enabled || !check))) return null
      saved.tasks = saved.tasks.map((t) => (t.id === id ? { ...t, enabled: false } : t))
      notWaiting(id)
      noNews(id)
      // What an earlier run left waiting for that session is let go too.
      cancelWaitingPrompt(id)
      const paused: ScheduledRun = { taskId: id, dueAt, at: Date.now(), status: 'failed', detail: REUSED_LOOSER, ...(check || trigger ? {} : { manual: true }) }
      saved.runs[id] = addRuns(saved.runs[id] ?? [], [paused])
      return paused
    }
    // Two agents at once would mix their changes to the folder.
    const left = isHere(task.cwd) || task.chat ? undefined : lastSession(task)
    if (left) await far.endLeft(task, left)
    started = await startRun(previous ? { ...task, continueSessionId: previous } : task, replacedSeen)
  } catch (err) {
    started = { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  const record: ScheduledRun = started.ok
    ? { taskId: task.id, dueAt, at: Date.now(), status: 'started', sessionId: started.sessionId, ...(trigger ? { detail: trigger } : {}), ...(check || trigger ? {} : { manual: true }) }
    : { taskId: task.id, dueAt, at: Date.now(), status: 'failed', detail: started.error }
  // Removed while it was being started: its record has nowhere to go, but the session it started
  // still works, so it keeps its place until it ends.
  if (!saved.tasks.some((x) => x.id === task.id)) {
    if (started.ok && check) saved.orphans = { ...saved.orphans, [started.sessionId]: record.at }
    return record
  }
  saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [record])
  // Its machine is there again: gone once more, that is news.
  if (started.ok) expiredTold.delete(task.id)
  // Started after all as the app quits: it does not come due again.
  if (started.ok && check) saved.checkedAt[task.id] = Math.max(saved.checkedAt[task.id] ?? 0, dueAt)
  return record
}

/** `apart`: the tasks with a run that waits for its machine to be reached, and when that run was due (or the news it is for came). */
export function scheduledTasks(): { tasks: ScheduledTask[]; runs: Record<string, ScheduledRun[]>; apart: Record<string, number> } {
  const apart = Object.keys(saved.apart ?? {}).flatMap((id): [string, number][] => {
    const at = saved.waiting[id] ?? saved.news?.[id]
    return at === undefined ? [] : [[id, at]]
  })
  return { tasks: saved.tasks, runs: saved.runs, apart: Object.fromEntries(apart) }
}

/** A requested edit can be refused. Leave the timer, watches and pending prompts alone until it is saved. */
function commitEdit(next: Saved): boolean {
  try {
    writeTasks(next, false)
  } catch (err) {
    // A run recorded earlier may still need saving. Never retry the refused edit.
    if (isDiskFull(err)) writeWaits(file, () => writeTasks(saved))
    console.warn('Oyakata could not save the scheduled tasks:', err)
    return false
  }
  saved = next
  return true
}

function forEdit(): Saved {
  return { ...saved, checkedAt: { ...saved.checkedAt }, waiting: { ...saved.waiting }, news: { ...saved.news }, apart: { ...saved.apart } }
}

/**
 * Adds a task, or replaces the one with its ID. It is looked at from now: nothing before it runs.
 * Pausing a task drops its place in the queue: resuming it does not start the run it was waiting for.
 * An edit of the form (`editing`) keeps whether the task is paused as it is now, and
 * does not bring back a task removed meanwhile: Pause, Resume and Remove may have happened while the
 * form was being saved.
 */
export function saveScheduledTask(value: unknown, editing: boolean | 'patch' | 'enabled' = false): ScheduledTask | null {
  // A window can stay on the form while another window or a command changes the task.
  // Apply its changes to the current task, including explicit clears, before validating the result.
  if (editing === 'patch' || editing === 'enabled') {
    if (!value || typeof value !== 'object' || !('id' in value)) return null
    const id = value.id
    const current = saved.tasks.find((t) => t.id === id)
    if (!current) return null
    if (editing === 'enabled') {
      if (!('enabled' in value) || typeof value.enabled !== 'boolean') return null
      return saveScheduledTask({ ...current, enabled: value.enabled })
    }
    // Never apply a prompt or launch options intended for one agent to a different one.
    if (!('fields' in value) || !value.fields || typeof value.fields !== 'object') return null
    if (!('vendor' in value) || !('cwd' in value) || value.vendor !== current.vendor || value.cwd !== current.cwd) return null
    if (('botId' in value ? value.botId : undefined) !== current.botId) return null
    return saveScheduledTask({ ...current, ...value.fields, id }, true)
  }
  const parsed = parseTask(value)
  if (!parsed) return null
  const at = saved.tasks.findIndex((t) => t.id === parsed.id)
  if (editing && at < 0) return null
  const before = at < 0 ? undefined : saved.tasks[at]
  const kept = editing ? { ...parsed, enabled: before!.enabled } : parsed
  // Going on again, it is not paused for anything.
  const { paused: _why, ...chat } = kept.chat ?? {}
  const task = kept.chat && kept.enabled ? { ...kept, chat: chat as NonNullable<ScheduledTask['chat']> } : kept
  const next = forEdit()
  next.tasks = at < 0 ? [...saved.tasks, task] : saved.tasks.map((t, i) => (i === at ? task : t))
  next.checkedAt[task.id] = Date.now()
  // What it waited for is not what it waits for now (or it waits for nothing): the watch is dropped.
  const watchChanged = JSON.stringify(before?.pullRequest) !== JSON.stringify(task.pullRequest)
  if (!task.enabled || watchChanged) delete next.news?.[task.id]
  // The run it waits for belongs to its old schedule: paused, or with another schedule, it is dropped.
  if (!task.enabled || task.schedule.kind === 'manual' || (before && JSON.stringify(before.schedule) !== JSON.stringify(task.schedule))) delete next.waiting[task.id]
  // In another folder, its machine is asked anew.
  if ((before && before.cwd !== task.cwd) || (next.waiting[task.id] === undefined && next.news?.[task.id] === undefined)) delete next.apart?.[task.id]
  if (!commitEdit(next)) return null
  if (before?.pullRequest && watchChanged) triggerDropped(task.id)
  if (!task.enabled || watchChanged) noNews(task.id)
  if (before && before.cwd !== task.cwd) {
    reachedAt.delete(task.id)
    refusedNews.delete(task.id)
  }
  // Nor does one that waits for its session go in once the task is paused.
  if (before?.enabled && !task.enabled) cancelWaitingPrompt(task.id)
  setTimer()
  changed()
  return task
}

export function removeScheduledTask(id: unknown): boolean {
  if (typeof id !== 'string') return false
  const next = forEdit()
  const watched = saved.tasks.some((t) => t.id === id && t.pullRequest)
  // Its run may still be at work: it keeps its place until it ends, though the task is gone.
  const last = saved.runs[id]?.findLast((r) => r.status === 'started' && !!r.sessionId && !r.manual)
  if (last?.sessionId && (Date.now() - last.at < SETTLE_MS || isWorking(last.sessionId))) next.orphans = { ...saved.orphans, [last.sessionId]: last.at }
  next.tasks = saved.tasks.filter((t) => t.id !== id)
  next.runs = { ...saved.runs }
  delete next.runs[id]
  delete next.checkedAt[id]
  delete next.news?.[id]
  delete next.apart?.[id]
  delete next.waiting[id]
  if (!commitEdit(next)) return false
  dropPrompts(id)
  if (watched) triggerDropped(id)
  noNews(id)
  setTimer()
  changed()
  return true
}

/** Runs a task now, apart from its schedule (unless its previous run is still going). */
export async function runScheduledTaskNow(id: unknown): Promise<ScheduledRun | null> {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task) return null
  const now = Date.now()
  if (goingOn(task)) {
    const skipped: ScheduledRun = { taskId: task.id, dueAt: now, at: now, status: 'skipped-running' }
    saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [skipped])
    save()
    return skipped
  }
  const record = await run(task, now)
  save()
  return record
}

/**
 * Whether a task is still going on with its last run (a session at work, or a command in the background).
 * One in a chat is only while its prompt waits: what the chat is at may be the person's, and the next waits for it.
 */
function goingOn(task: ScheduledTask): boolean {
  if (task.chat) return starting.has(task.id) || chats.held(task.id)
  return starting.has(task.id) || backgroundRunning.has(task.id) || lastGoesOn(task)
}

const lastSession = (task: ScheduledTask): string | undefined => saved.runs[task.id]?.findLast((r) => r.status === 'started')?.sessionId

function lastGoesOn(task: ScheduledTask): boolean {
  const last = lastSession(task)
  return !!last && isGoingOn(last)
}

/**
 * Whether a task's run has just started a session, whose agent may not say yet that it is at work.
 * Not of one in a chat: its prompts go in there one after the other.
 */
function justStarted(task: ScheduledTask): boolean {
  if (task.chat) return false
  const last = saved.runs[task.id]?.findLast((r) => r.status === 'started')
  return !!last?.sessionId && Date.now() - last.at < SETTLE_MS
}

/** Keep a watch for a task only a newer version can read, without looking at it in this version. */
export function scheduledTaskExists(id: string): boolean | 'unread' {
  if (saved.tasks.some((t) => t.id === id)) return true
  return notRead.tasks.some((t) => (t as { id: string }).id === id) ? 'unread' : false
}

/** Local watches can be rebuilt from the folder. For a task elsewhere, only its saved watch identifies the repository. */
export function tasksWaitingForPullRequest(): WaitingTask[] {
  return saved.tasks.flatMap((t) => {
    if (!t.pullRequest) return []
    const task = { id: t.id, cwd: t.cwd, ...t.pullRequest }
    if (isHere(t.cwd)) return [task]
    const newsAt = saved.news?.[t.id]
    return newsAt === undefined ? [] : [{ ...task, pending: { createdAt: t.createdAt, newsAt } }]
  })
}

/**
 * Runs a task for news of the pull request it waits for: its prompt, then what came (which says it
 * was written by others). False when it cannot run now, so the news is held and told at the next
 * look; true when it ran or failed to (its history says), or when nothing is to run (the task is gone
 * or paused: what came is let go).
 * No check of its own is looked at: the news is the reason to run.
 * A task on another machine has it reached first, and while it cannot be, the news is held too: all of
 * it goes in one run once the machine is back, as long after the latest of it as a run that was due may
 * be caught up with. `last`: this is not given again, so it is not held.
 */
export async function wakeTaskForPullRequest(id: string, news: string, last = false): Promise<boolean> {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task || !task.enabled) return true
  if (stopping || goingOn(task) || (!last && justStarted(task))) return false
  const now = Date.now()
  if (!last && !isHere(task.cwd)) {
    const refused = refusedNews.get(id)
    const held = newsText.get(id)
    const newer = held && held.text !== news
    const cameAt = newer ? now : (saved.news?.[id] ?? now)
    // The first time after a start its machine is tried before anything is let go: what came while the app was closed may be new.
    // Check again after the machine answers, even though it is no longer marked apart.
    const late = refused === undefined && held && !held.restored && !newer && (held.expired || (saved.apart?.[id] && pastCatchUp(task, cameAt, now)))
    if (refused !== undefined || late) {
      if (refused !== undefined) tellStopped(task, refused)
      else tellExpired(task)
      saved.runs[id] = addRuns(saved.runs[id] ?? [], [refused !== undefined
        ? { taskId: id, dueAt: cameAt, at: now, status: 'failed', detail: refused }
        : { taskId: id, dueAt: cameAt, at: now, status: 'skipped-apart', detail: parsePlace(task.cwd)?.machine?.name }])
      noNews(id)
      save()
      return true
    }
    if (!reachedLately(task)) {
      // Only the time survived a restart. Until a connection fails, it may belong to older news.
      if (!held || newer) newsText.set(id, { text: news, restored: !held && saved.news?.[id] !== undefined })
      if (saved.news?.[id] !== cameAt) {
        saved.news = { ...saved.news, [id]: cameAt }
        save()
      }
      reachFor(task)
      return false
    }
  }
  noNews(id)
  // A run that could not start is in the task's history as failed; the news is not held for it again and again.
  await run({ ...task, prompt: `${task.prompt}\n\n${news}` }, now, false, `Pull request #${task.pullRequest?.number ?? '?'}`)
  save()
  return true
}

/** A task no longer waits for a pull request (it is over, or its watch ended). */
export function endPullRequestWait(id: string): void {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task?.pullRequest) return
  noNews(id)
  const { pullRequest: _gone, ...rest } = task
  saved.tasks = saved.tasks.map((t) => (t.id === id ? rest : t))
  save()
}
