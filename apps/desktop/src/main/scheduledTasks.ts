// Scheduled tasks, run by the app while it runs (its window may be closed: it keeps running by its
// icon). When each is due and what to do with missed times is core's (scheduled.ts); here the tasks
// and their runs are kept in the data folder, and looked at when the next of them comes due (one
// timer, none with no task to run) and when the computer wakes; each run is started through
// `start` (a window's page starts the session).

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { addRuns, lastLine, decideDue, nextDue, parseTask, quoteShellArg, sessionEnv, taskToSave, unknownKeys, type ChatPause, type ScheduledChat, type ScheduledRun, type ScheduledTask } from '@oyakata/core'
import { withDeadline } from '../shared/childEnd'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { runHidden } from './hiddenRun'

/** What starting a run gave: the session it started, or why it did not (`inUse`: the bot's work conversation to be replaced is in use, so it was left as it is). */
export type ScheduledStart = { ok: true; sessionId: string; sent?: boolean } | { ok: false; error: string; inUse?: true }

/** How the chat a task goes on in is now: `busy` for all that passes by itself, `limit` for a usage limit reached (`limit`: when it starts again, if known). */
export type ChatNow = 'waits' | 'busy' | 'ended' | Exclude<ChatPause, 'over'> | { limit: string }
export interface ChatParts {
  now(chat: ScheduledChat): ChatNow | Promise<ChatNow>
  /** Gives it the prompt, only while it waits; whether it went. */
  send(sessionId: string, prompt: string): Promise<boolean>
}

const SAVED_KEYS: ReadonlySet<string> = new Set(['tasks', 'runs', 'checkedAt', 'waiting', 'orphans'] satisfies (keyof Saved)[])

interface Saved {
  tasks: ScheduledTask[]
  runs: Record<string, ScheduledRun[]>
  /** When each task was last looked at: what was due since then is what is due now. */
  checkedAt: Record<string, number>
  /** Runs due that wait for one at work to end (the time each was due): kept, so a restart does not lose them. */
  waiting: Record<string, number>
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
/** The longest the timer is set for: a clock changed meanwhile is caught up with by then. */
const LONGEST_WAIT_MS = 6 * 60 * 60_000
let file = ''
let saved: Saved = { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
/**
 * What the file holds that this version cannot read: tasks of a kind a newer version added (a
 * schedule it does not know), and other keys of the file. Written back as they were, with their
 * runs, for going back to that version.
 */
let notRead: { tasks: unknown[]; keys: Record<string, unknown> } = { tasks: [], keys: {} }
let startRun: (task: ScheduledTask) => Promise<ScheduledStart> = async () => ({ ok: false, error: 'Not ready' })
let isWorking: (sessionId: string) => boolean = () => false
/** Whether a session waits for the person to trust its folder: its run is not over, but nothing of it runs. */
let waitsForTrust: (sessionId: string) => boolean = () => false
/** Whether a run's session is still at it, so the task's next run is not started beside it. */
const isGoingOn = (sessionId: string) => isWorking(sessionId) || waitsForTrust(sessionId)
/** Gives a bot a task's prompt, as what came in for it (`run`: the run it is, see botRunFailed); false when there is no such bot. */
let giveBot: (botId: string, taskName: string, prompt: string, run: { taskId: string; at: number }) => boolean = () => false
let chats: ChatParts = { now: () => 'busy', send: async () => false }
let changed: () => void = () => {}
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
/** The app is quitting: no run is started, and one whose check or command is cut short by it is not recorded. */
let stopping = false
/** What the look going on found due, and the run it is at now (its check, or its start). */
let dueNow = new Map<string, number>()
let runningNow: { taskId: string; dueAt: number } | null = null
/** The longest a background run may take before it is stopped. */
const BACKGROUND_MS = 60 * 60_000

function load(): Saved {
  try {
    const raw = (readJsonKeepingUnreadable(file) ?? {}) as Partial<Saved>
    const all: unknown[] = Array.isArray(raw.tasks) ? raw.tasks : []
    const tasks = all.flatMap((t) => {
      const task = parseTask(t)
      return task ? [task] : []
    })
    // Only one with an ID: one with none is no task of any version's.
    // One of an ID a task read has is not kept: it would be written back beside it.
    const read = new Set(tasks.map((t) => t.id))
    const others = all.filter((t) => !parseTask(t) && typeof (t as { id?: unknown } | null)?.id === 'string' && !read.has((t as { id: string }).id))
    notRead = { tasks: others, keys: unknownKeys(raw, SAVED_KEYS) }
    const ids = new Set([...tasks.map((t) => t.id), ...others.map((t) => (t as { id: string }).id)])
    const keep = <T>(map: unknown): Record<string, T> =>
      Object.fromEntries(Object.entries(map && typeof map === 'object' ? (map as Record<string, T>) : {}).filter(([id]) => ids.has(id)))
    return { tasks, runs: keep<ScheduledRun[]>(raw.runs), checkedAt: keep<number>(raw.checkedAt), waiting: keep<number>(raw.waiting), orphans: raw.orphans && typeof raw.orphans === 'object' ? (raw.orphans as Record<string, number>) : {} }
  } catch {
    return { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
  }
}

function save(): void {
  try {
    writeFileInPlaceSync(file, JSON.stringify({ ...notRead.keys, ...saved, tasks: [...saved.tasks.map(taskToSave), ...notRead.tasks] }))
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
 * `missed` is told of the tasks whose time passed with no run for it; `inChats` reaches the chats some go on in.
 */
export function startScheduledTasks(dataDir: string, start: typeof startRun, working: typeof isWorking, onChange: () => void, give: typeof giveBot = () => false, dropped: typeof triggerDropped = () => {}, waits: typeof waitsForTrust = () => false, missed: typeof tellMissed = () => {}, inChats: ChatParts = { now: () => 'busy', send: async () => false }): void {
  file = join(dataDir, 'scheduled-tasks.json')
  notRead = { tasks: [], keys: {} }
  saved = existsSync(file) ? load() : { tasks: [], runs: {}, checkedAt: {}, waiting: {} }
  stopping = false
  startRun = start
  isWorking = working
  waitsForTrust = waits
  tellMissed = missed
  chats = inChats
  changed = onChange
  giveBot = give
  triggerDropped = dropped
  // Back from sleep: what came due meanwhile is looked at at once.
  // (Loaded when asked, so this file can be run by a test outside the app.)
  void import('electron').then((e) => e.powerMonitor?.on('resume', () => void lookNow()), () => {})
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

/** Sets the one timer for the next time a task comes due; none when no task is to run. */
function setTimer(now = Date.now()): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!file || stopping) return
  let next = Infinity
  const someWait = Object.keys(saved.waiting).length > 0
  if (someWait) next = now + WAITING_LOOK_MS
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
      // Its chat may be at work on anything: the run waits for it (see start).
      const last = task.chat ? undefined : saved.runs[task.id]?.findLast((r) => r.status === 'started')
      const decision = decideDue(task, since, now, starting.has(task.id) || backgroundRunning.has(task.id) || (!!last?.sessionId && isGoingOn(last.sessionId)))
      // Never back: a clock set back does not make the times since then due again.
      saved.checkedAt[task.id] = Math.max(since, now)
      if (decision.skipped.length) saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], decision.skipped)
      // One that runs now for the latest time makes up for those before it; one skipped for a run still going is at work.
      if (decision.skipped.at(-1)?.status === 'skipped-missed' && decision.run === null) missed.push(task)
      // Its latest due time replaces an older one still waiting.
      // In a chat it is the other way round: the one that waits for it stays, and the new one is passed over.
      if (decision.run !== null && task.chat && saved.waiting[task.id] !== undefined) {
        saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [{ taskId: task.id, dueAt: decision.run, at: now, status: 'skipped-busy' }])
      } else if (decision.run !== null) {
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
  delete saved.waiting[taskId]
  saved.checkedAt[taskId] = dueAt - 1
}

/** Pauses a task whose chat it cannot go on in, saying why; what waited for the chat is let go. */
function pauseChat(taskId: string, why: ChatPause): void {
  saved.tasks = saved.tasks.map((t) => (t.id === taskId && t.chat ? { ...t, enabled: false, chat: { ...t.chat, paused: why } } : t))
  delete saved.waiting[taskId]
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
  /** Looked at in this round: one whose chat is not free waits on. */
  const looked = new Set<string>()
  while (runningCount() < MAX_RUNNING) {
    // The one that was due first, not the first one listed.
    const next = Object.entries(saved.waiting).filter(([id]) => !starting.has(id) && !looked.has(id)).sort((a, b) => a[1] - b[1])[0]
    if (!next || stopping) return
    looked.add(next[0])
    delete saved.waiting[next[0]]
    // Removed or paused while it waited.
    const task = saved.tasks.find((t) => t.id === next[0])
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
  if (!runs?.some((r) => r.at === run.at && r.status === 'completed')) return
  saved.runs[run.taskId] = runs.map((r) => (r.at === run.at && r.status === 'completed' ? { ...r, status: 'failed', detail: `Given to the bot: ${why}` } : r))
  save()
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
  if (task.chat) return startInChat(task, task.chat.sessionId, dueAt, !check)
  // A shell task kept in the background has no session: it is started here, and recorded when it ends.
  if (task.vendor === 'shell' && task.background) return runInBackground(task, dueAt, !check)
  let started: ScheduledStart
  try {
    // Going on in the previous run's session (the page starts a new one when it is gone).
    const previous = task.reuseSession ? saved.runs[task.id]?.findLast((r) => r.status === 'started' && !!r.sessionId)?.sessionId : undefined
    started = await startRun(previous ? { ...task, continueSessionId: previous } : task)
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
  // Started after all as the app quits: it does not come due again.
  if (started.ok && check) saved.checkedAt[task.id] = Math.max(saved.checkedAt[task.id] ?? 0, dueAt)
  return record
}

/** A run in the task's own chat: null when it waits for it, or the chat is not there any more and the task is paused. */
async function startInChat(task: ScheduledTask, sessionId: string, dueAt: number, manual: boolean): Promise<ScheduledRun | null> {
  const wait = (): null => {
    // Unless a later time took its place meanwhile, or it was removed or paused.
    if (saved.tasks.some((t) => t.id === task.id && t.enabled)) saved.waiting[task.id] ??= dueAt
    return null
  }
  const now = await chats.now(task.chat!)
  // Removed or paused meanwhile.
  if (!manual && !saved.tasks.some((t) => t.id === task.id && t.enabled)) return null
  if (now === 'gone' || now === 'elsewhere' || now === 'looser') {
    pauseChat(task.id, now)
    return null
  }
  if (now === 'busy') return wait()
  let record: ScheduledRun
  const by = manual ? { manual: true } : {}
  if (typeof now === 'object') record = { taskId: task.id, dueAt, at: Date.now(), status: 'skipped-limit', ...(now.limit ? { detail: now.limit } : {}), ...by }
  else if (now === 'waits') {
    if (!(await chats.send(sessionId, task.prompt).catch(() => false))) return wait()
    record = { taskId: task.id, dueAt, at: Date.now(), status: 'started', sessionId, ...by }
  } else {
    // Its agent is not running: started again in the chat, by a page, and given the prompt.
    const started = await startRun({ ...task, continueSessionId: sessionId }).catch((err): ScheduledStart => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    record = { taskId: task.id, dueAt, at: Date.now(), ...(started.ok ? { status: 'started', sessionId } : { status: 'failed', detail: started.error }), ...by }
  }
  if (!saved.tasks.some((t) => t.id === task.id)) return record
  saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [record])
  if (record.status === 'started' && !manual) saved.checkedAt[task.id] = Math.max(saved.checkedAt[task.id] ?? 0, dueAt)
  return record
}

export function scheduledTasks(): { tasks: ScheduledTask[]; runs: Record<string, ScheduledRun[]> } {
  return { tasks: saved.tasks, runs: saved.runs }
}

/**
 * Adds a task, or replaces the one with its ID. It is looked at from now: nothing before it runs.
 * Pausing a task drops its place in the queue: resuming it does not start the run it was waiting for.
 * An edit of the form (`editing`) keeps whether the task is paused as it is now, and
 * does not bring back a task removed meanwhile: Pause, Resume and Remove may have happened while the
 * form was being saved.
 */
export function saveScheduledTask(value: unknown, editing = false): ScheduledTask | null {
  const parsed = parseTask(value)
  if (!parsed) return null
  const at = saved.tasks.findIndex((t) => t.id === parsed.id)
  if (editing && at < 0) return null
  const before = at < 0 ? undefined : saved.tasks[at]
  const kept = editing ? { ...parsed, enabled: before!.enabled } : parsed
  // Going on again, it is not paused for anything.
  const { paused: _why, ...chat } = kept.chat ?? {}
  const task = kept.chat && kept.enabled ? { ...kept, chat: chat as NonNullable<ScheduledTask['chat']> } : kept
  saved.tasks = at < 0 ? [...saved.tasks, task] : saved.tasks.map((t, i) => (i === at ? task : t))
  saved.checkedAt[task.id] = Date.now()
  // What it waited for is not what it waits for now (or it waits for nothing): the watch is dropped.
  if (before?.pullRequest && JSON.stringify(before.pullRequest) !== JSON.stringify(task.pullRequest)) triggerDropped(task.id)
  // The run it waits for belongs to its old schedule: paused, or with another schedule, it is dropped.
  if (!task.enabled || task.schedule.kind === 'manual' || (before && JSON.stringify(before.schedule) !== JSON.stringify(task.schedule))) delete saved.waiting[task.id]
  save()
  return task
}

export function removeScheduledTask(id: unknown): void {
  if (typeof id !== 'string') return
  // Its run may still be at work: it keeps its place until it ends, though the task is gone.
  const last = saved.runs[id]?.findLast((r) => r.status === 'started' && !!r.sessionId && !r.manual)
  if (last?.sessionId && (Date.now() - last.at < SETTLE_MS || isWorking(last.sessionId))) saved.orphans = { ...saved.orphans, [last.sessionId]: last.at }
  if (saved.tasks.some((t) => t.id === id && t.pullRequest)) triggerDropped(id)
  saved.tasks = saved.tasks.filter((t) => t.id !== id)
  delete saved.waiting[id]
  delete saved.runs[id]
  delete saved.checkedAt[id]
  save()
}

/** Runs a task now, apart from its schedule (unless its previous run is still going). */
export async function runScheduledTaskNow(id: unknown): Promise<ScheduledRun | null> {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task) return null
  const last = saved.runs[task.id]?.findLast((r) => r.status === 'started')
  const now = Date.now()
  if (starting.has(task.id) || backgroundRunning.has(task.id) || (!task.chat && last?.sessionId && isGoingOn(last.sessionId))) {
    const skipped: ScheduledRun = { taskId: task.id, dueAt: now, at: now, status: 'skipped-running' }
    saved.runs[task.id] = addRuns(saved.runs[task.id] ?? [], [skipped])
    save()
    return skipped
  }
  const record = await run(task, now)
  save()
  return record
}

/** Whether a task is still going on with its last run (a session at work, or a command in the background). */
function goingOn(task: ScheduledTask): boolean {
  const last = saved.runs[task.id]?.findLast((r) => r.status === 'started')
  return starting.has(task.id) || backgroundRunning.has(task.id) || !!(last?.sessionId && isGoingOn(last.sessionId))
}

/** Whether a task exists (a pull request is watched for it only while it does). */
export function scheduledTaskExists(id: string): boolean {
  return saved.tasks.some((t) => t.id === id)
}

/**
 * Runs a task for news of the pull request it waits for: its prompt, then what came (which says it
 * was written by others). False when it cannot run now, so the news is held and told at the next
 * look; true when it ran or failed to (its history says), or when nothing is to run (the task is gone
 * or paused: what came is let go).
 * No check of its own is looked at: the news is the reason to run.
 */
export async function wakeTaskForPullRequest(id: string, news: string): Promise<boolean> {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task || !task.enabled) return true
  if (stopping || goingOn(task)) return false
  const now = Date.now()
  // A run that could not start is in the task's history as failed; the news is not held for it again and again.
  await run({ ...task, prompt: `${task.prompt}\n\n${news}` }, now, false, `Pull request #${task.pullRequest?.number ?? '?'}`)
  save()
  return true
}

/** A task no longer waits for a pull request (it is over, or its watch ended). */
export function endPullRequestWait(id: string): void {
  const task = saved.tasks.find((t) => t.id === id)
  if (!task?.pullRequest) return
  const { pullRequest: _gone, ...rest } = task
  saved.tasks = saved.tasks.map((t) => (t.id === id ? rest : t))
  save()
}
