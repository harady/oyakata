// The pull requests bots and scheduled tasks asked to be woken for, kept in the data folder through
// a restart, and looked at every couple of minutes while there is any. What a look decides is in the
// core (pullRequestWatch.ts); this keeps the list, reads each repository once per round, and wakes.
// Nothing runs while no watch is kept: no timer, no read.

import { existsSync, readFileSync } from 'node:fs'
import {
  autoFixSent,
  foldFlush,
  foldOffer,
  isBotId,
  lookAtAutoFix,
  lookAtWatch,
  newWatchMemory,
  noteReadFailure,
  watchEndMessage,
  watchMessage,
  watchUntil,
  PULL_REQUEST_SIGNALS,
  WATCH_LONGEST_MS,
  type AutoFixAsk,
  type AutoFixComment,
  type PullRequestEvent,
  type PullRequestSignal,
  type PullRequestSnapshot,
  type PullRequestWatchMemory,
  type WakeFold,
  type WatchEnd,
} from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace.ts'

/** How often the watched pull requests are looked at. */
export const WATCH_LOOK_MS = 2 * 60_000
/** Watches one bot may keep, so a bot cannot make the app read without end. */
export const WATCHES_PER_BOT = 10

/** Who a watch wakes: a bot (its ID), a scheduled task (`task:` and its ID), or a session Auto-fix is on for (`session:` and its ID). */
export const taskWatcher = (taskId: string): string => `task:${taskId}`
export const taskOfWatcher = (by: string): string | undefined => (/^task:[\w-]{1,64}$/.test(by) ? by.slice(5) : undefined)
export const sessionWatcher = (sessionId: string): string => `session:${sessionId}`
export const sessionOfWatcher = (by: string): string | undefined => (/^session:[\w-]{1,64}$/.test(by) ? by.slice(8) : undefined)
export const isWatcher = (by: unknown): by is string =>
  isBotId(by) || (typeof by === 'string' && (taskOfWatcher(by) !== undefined || sessionOfWatcher(by) !== undefined))

export interface StoredWatch {
  id: string
  /** A folder of the repository the pull request is in. */
  root: string
  number: number
  /** The bot or task to wake. */
  by: string
  signals: PullRequestSignal[]
  until: number
  draft?: boolean
  createdAt: number
  memory: PullRequestWatchMemory
  /** News not sent yet (no one could be woken, or a wake was just made): the memory counts it as seen. */
  held?: PullRequestEvent[]
}

/** What a read of one pull request gave: the snapshot with its title and page, or nothing when it could not be read. */
export type WatchRead = { snapshot: PullRequestSnapshot; title?: string; url: string } | null

export interface WatchDeps {
  now: () => number
  /** Whether the computer has a network: without one, a pull request not read says nothing of it. */
  online?: () => boolean
  /** Reads the pull requests of one repository, all in one round; a number missing from the answer could not be read. */
  read: (root: string, numbers: number[]) => Promise<Map<number, WatchRead>>
  /** Wakes the bot with the text; false when it cannot be woken now (it is tried again at the next look, unless this is the `last` it is told). */
  wake: (by: string, text: string, last?: boolean) => boolean | Promise<boolean>
  /** A watch is over (the pull request ended, or the watch did), after what it had to say was sent. */
  ended?: (watch: StoredWatch, why: WatchEnd) => void
  /** Auto-fix, for the watches of sessions: what they ask is put to the session's agent. */
  autoFix?: {
    /** Whether the session is still there to answer for; undefined when that is not known yet (the app is loading). */
    alive: (sessionId: string) => boolean | undefined
    /** Puts the ask to the session's agent when it waits; false when it did not go (asked again at the next look). */
    say: (sessionId: string, ask: AutoFixAsk, pr: { root: string; number: number; url: string; title?: string }) => Promise<boolean>
    /** Whether a conflict is not to be asked about now (the person stopped the agent's work). */
    holdsConflict?: (sessionId: string) => boolean
  }
}

/** A watch of a session's Auto-fix never runs out; JSON keeps this number as it is. */
const NO_END = Number.MAX_SAFE_INTEGER

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const ints = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isSafeInteger(n)) : [])
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

/**
 * The version of the file. Versions of the app that wrote 1 dropped the watches of tasks at every start:
 * what theirs remember may be long past.
 */
const FILE_VERSION = 2

/** A task that waits for a pull request, as far as its watch goes. */
export interface WaitingTask {
  id: string
  cwd: string
  number: number
  signals?: readonly PullRequestSignal[]
  /** A task on another machine with undelivered news. Its folder cannot tell us the repository. */
  pending?: { createdAt: number; newsAt: number }
}

/** One piece of held news as kept, checked. */
function parseEvent(value: unknown): PullRequestEvent[] {
  if (!isRecord(value)) return []
  if (value.kind === 'merged' || value.kind === 'closed') return [{ kind: value.kind }]
  if (value.kind === 'checks') return [{ kind: 'checks', names: strings(value.names), links: strings(value.links) }]
  if (value.kind !== 'review' || !Array.isArray(value.comments)) return []
  const comments = value.comments.filter((c): c is AutoFixComment => isRecord(c) && Number.isSafeInteger(c.id) && typeof c.path === 'string' && typeof c.body === 'string' && typeof c.author === 'string')
  return comments.length ? [{ kind: 'review', comments }] : []
}

/** One watch as kept, checked; null when it is not one. */
export function parseWatch(value: unknown): StoredWatch | null {
  if (!isRecord(value)) return null
  const { id, root, number, by, until, createdAt } = value
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || typeof root !== 'string' || !root) return null
  if (!Number.isSafeInteger(number) || (number as number) <= 0 || !isWatcher(by) || typeof until !== 'number' || !Number.isFinite(until)) return null
  const signals = strings(value.signals).filter((s): s is PullRequestSignal => (PULL_REQUEST_SIGNALS as readonly string[]).includes(s))
  const m = isRecord(value.memory) ? value.memory : {}
  const memory: PullRequestWatchMemory = {
    started: m.started === true,
    head: typeof m.head === 'string' ? m.head : '',
    failures: strings(m.failures),
    seen: ints(m.seen),
    fixWakes: Number.isSafeInteger(m.fixWakes) ? (m.fixWakes as number) : 0,
    commentWakes: Number.isSafeInteger(m.commentWakes) ? (m.commentWakes as number) : 0,
    readFailures: Number.isSafeInteger(m.readFailures) ? (m.readFailures as number) : 0,
    ...(m.ended === true ? { ended: true } : {}),
    ...(Array.isArray(m.conflicts) ? { conflicts: strings(m.conflicts).slice(-50) } : {}),
  }
  const held = Array.isArray(value.held) ? value.held.flatMap(parseEvent) : []
  return {
    id,
    root,
    number: number as number,
    by,
    signals: signals.length ? signals : [...PULL_REQUEST_SIGNALS],
    until,
    ...(value.draft === true ? { draft: true } : {}),
    createdAt: typeof createdAt === 'number' ? createdAt : 0,
    memory,
    ...(held.length ? { held } : {}),
  }
}

export class PullRequestWatches {
  private list: StoredWatch[] = []
  private unread: unknown[] = []
  private readonly folds = new Map<string, WakeFold>()
  private timer: ReturnType<typeof setInterval> | null = null
  private looking = false
  private again = false
  private file: string | null = null

  private readonly deps: WatchDeps

  constructor(deps: WatchDeps) {
    this.deps = deps
  }

  /** Takes up again what was kept in `file`; the watches that ran out meanwhile are looked at once more and end. */
  restore(file: string, exists: (by: string) => boolean | 'unread', waiting: WaitingTask[] = []): void {
    this.file = file
    let raw: unknown
    try {
      raw = readJsonKeepingUnreadable(file)
    } catch {
      return
    }
    const kept = isRecord(raw) && Array.isArray(raw.watches) ? raw.watches : []
    this.unread = []
    this.list = kept.flatMap((w) => {
      const watch = parseWatch(w)
      if (!watch) return []
      const owner = exists(watch.by)
      if (!owner) return []
      let active = watch
      // One not looked at for who knows how long begins anew: what came meanwhile starts nothing now.
      if (taskOfWatcher(watch.by) && !(isRecord(raw) && Number(raw.version) >= FILE_VERSION)) {
        const { held: _old, ...rest } = watch
        const now = this.deps.now()
        active = { ...rest, memory: newWatchMemory(), until: watch.until > now ? watch.until : watchUntil(now, WATCH_LONGEST_MS) }
      }
      if (owner === 'unread') {
        this.unread.push(active === watch ? w : active)
        return []
      }
      return [active]
    })
    if ((isRecord(raw) && Array.isArray(raw.watches)) || !existsSync(file)) this.recoverHeld(file, waiting)
    for (const w of this.list) if (w.held) this.folds.set(w.id, { lastWakeAt: 0, held: [...w.held] })
    this.arm()
  }

  /** The task runs elsewhere, but its pull request belonged to a checkout here.
   * Only the watch knows which one and what is owed. Never guess from the task's folder. */
  private recoverHeld(file: string, waiting: WaitingTask[]): void {
    const missing = waiting.filter((t) => t.pending && !this.list.some((w) => w.by === taskWatcher(t.id)))
    if (!missing.length) return
    try {
      const backup: unknown = JSON.parse(readFileSync(file + '.bak', 'utf8'))
      if (!isRecord(backup) || backup.version !== FILE_VERSION || !Array.isArray(backup.watches)) return
      const watches = backup.watches.map(parseWatch).filter((w): w is StoredWatch => w !== null)
      for (const task of missing) {
        const { createdAt, newsAt } = task.pending!
        const matches = watches.filter((w) => w.by === taskWatcher(task.id))
        const watch = matches[0]
        if (matches.length !== 1 || !watch?.held?.length || watch.number !== task.number ||
            watch.createdAt < createdAt || watch.createdAt > newsAt || this.list.some((w) => w.id === watch.id)) continue
        const signals = task.signals ?? PULL_REQUEST_SIGNALS
        if (signals.length !== watch.signals.length || !signals.every((s) => watch.signals.includes(s))) continue
        this.list.push(watch)
      }
    } catch {
      // No usable backup. A time and a pull request number alone cannot identify the repository.
    }
  }

  /**
   * Watches again for the tasks that wait for a pull request with no watch kept: earlier versions of the app
   * lost them. Each begins with its pull request as it is at the next look, so nothing past starts a run.
   */
  async watchTasksAgain(waiting: () => WaitingTask[], rootOf: (folder: string) => Promise<string | null>): Promise<void> {
    const without = () => waiting().filter((t) => !t.pending && !this.list.some((w) => w.by === taskWatcher(t.id)))
    for (const task of without()) {
      const root = await rootOf(task.cwd).catch(() => null)
      // Changed, removed or watched meanwhile: left as it is.
      if (!root || !without().some((t) => t.id === task.id && t.cwd === task.cwd && t.number === task.number)) continue
      this.add({ root, number: task.number, by: taskWatcher(task.id), signals: task.signals, forMs: WATCH_LONGEST_MS })
    }
  }

  all(): readonly StoredWatch[] {
    return this.list
  }

  /** Starts watching a pull request for a bot or a task; the one already watched by it is made as new asks. */
  add(ask: { root: string; number: number; by: string; signals?: readonly PullRequestSignal[]; forMs?: number; draft?: boolean; baseline?: PullRequestSnapshot }): { ok: true; watch: StoredWatch } | { ok: false; error: string } {
    if (!isWatcher(ask.by)) return { ok: false, error: 'Only a bot or a scheduled task can watch a pull request.' }
    if (!ask.root || !Number.isSafeInteger(ask.number) || ask.number <= 0) return { ok: false, error: 'That is not a pull request.' }
    const signals = (ask.signals ?? PULL_REQUEST_SIGNALS).filter((s) => (PULL_REQUEST_SIGNALS as readonly string[]).includes(s))
    if (!signals.length) return { ok: false, error: 'Nothing was asked to be told.' }
    const now = this.deps.now()
    this.list = this.list.filter((w) => !(w.by === ask.by && w.root === ask.root && w.number === ask.number))
    if (this.list.filter((w) => w.by === ask.by).length >= WATCHES_PER_BOT) return { ok: false, error: `A bot may watch ${WATCHES_PER_BOT} pull requests at a time.` }
    const watch: StoredWatch = {
      id: `w${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      root: ask.root,
      number: ask.number,
      by: ask.by,
      signals: [...signals],
      until: watchUntil(now, ask.forMs),
      ...(ask.draft ? { draft: true } : {}),
      createdAt: now,
      memory: newWatchMemory(),
    }
    // What the asker has just read is the baseline: the first round tells only what is new since.
    if (ask.baseline) lookAtWatch(watch, watch.memory, ask.baseline, now)
    this.list.push(watch)
    this.keep()
    this.arm()
    return { ok: true, watch }
  }

  /** The sessions Auto-fix is on for, as kept. */
  sessionIds(): string[] {
    return this.list.flatMap((w) => { const id = sessionOfWatcher(w.by); return id ? [id] : [] })
  }

  /** Auto-fix on for a session's pull request: the watch there already is for it goes on, one for another pull request is replaced. */
  watchSession(sessionId: string, root: string, number: number): boolean {
    const by = sessionWatcher(sessionId)
    if (!root || !Number.isSafeInteger(number) || number <= 0 || !isWatcher(by)) return false
    if (this.list.some((w) => w.by === by && w.root === root && w.number === number)) return false
    this.list = this.list.filter((w) => w.by !== by)
    this.list.push({ id: `w${this.deps.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, root, number, by, signals: ['checks', 'review'], until: NO_END, draft: true, createdAt: this.deps.now(), memory: newWatchMemory() })
    this.keep()
    this.arm()
    return true
  }

  /** Auto-fix off for a session (or the session gone); true when it was on. */
  unwatchSession(sessionId: string): boolean {
    const by = sessionWatcher(sessionId)
    const before = this.list.length
    this.list = this.list.filter((w) => w.by !== by)
    return this.drop(before)
  }

  /** Stops watching; true when there was such a watch. */
  remove(by: string, root: string, number: number): boolean {
    const before = this.list.length
    this.list = this.list.filter((w) => !(w.by === by && w.root === root && w.number === number))
    return this.drop(before)
  }

  /** A bot removed watches nothing more. */
  botRemoved(botId: string): void {
    const before = this.list.length
    this.list = this.list.filter((w) => w.by !== botId)
    this.drop(before)
  }

  /** Stops the timer (the app quits). */
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** One round: every watched repository is read once, each watch decides, and the bots are woken. */
  async look(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const byRoot = new Map<string, StoredWatch[]>()
      for (const w of this.list) byRoot.set(w.root, [...(byRoot.get(w.root) ?? []), w])
      for (const [root, watches] of byRoot) {
        const read = await this.deps.read(root, [...new Set(watches.map((w) => w.number))]).catch(() => new Map<number, WatchRead>())
        for (const w of watches) {
          if (!this.list.includes(w)) continue
          await this.decide(w, read.get(w.number) ?? null)
        }
      }
      this.keep()
    } finally {
      this.looking = false
      this.arm()
      if (this.again) this.lookSoon()
    }
  }

  /** Looks now, or once more after the look going on. */
  lookSoon(): void {
    this.again = this.looking
    if (!this.looking && this.list.length) void this.look()
  }

  /** One look for a session's Auto-fix: what is to be answered goes to its agent when it waits, and only then is it counted. */
  private async decideSession(w: StoredWatch, sessionId: string, read: WatchRead): Promise<void> {
    const auto = this.deps.autoFix
    const alive = auto?.alive(sessionId)
    if (!auto || alive === undefined) return
    let ended = !alive
    if (!ended && read) {
      const look = lookAtAutoFix(w.memory, read.snapshot, { holdConflict: auto.holdsConflict?.(sessionId) === true })
      if (look.end) ended = true
      else if (look.ask) {
        const sent = await Promise.resolve(auto.say(sessionId, look.ask, { root: w.root, number: w.number, url: read.url, ...(read.title ? { title: read.title } : {}) })).catch(() => false)
        if (sent) {
          autoFixSent(w.memory, look.ask)
          this.keep()
        }
      }
    }
    // Not read: tried again at the next look, however often it fails, as Auto-fix always did.
    if (!ended) return
    this.list = this.list.filter((x) => x !== w)
    try {
      this.deps.ended?.(w, 'ended')
    } catch (err) {
      console.warn('Oyakata could not close an Auto-fix watch:', err)
    }
  }

  private async decide(w: StoredWatch, read: WatchRead): Promise<void> {
    const session = sessionOfWatcher(w.by)
    if (session) return this.decideSession(w, session, read)
    const now = this.deps.now()
    const fold = this.folds.get(w.id) ?? { lastWakeAt: 0, held: [] }
    this.folds.set(w.id, fold)
    let end: WatchEnd | undefined
    let events: PullRequestEvent[] = []
    if (!read) {
      end = this.deps.online?.() === false ? undefined : noteReadFailure(w.memory)
      // A task's that began anew and was not read since is tried until its time is up: to end sooner would start an agent just after an update.
      if (end && !w.memory.started && taskOfWatcher(w.by)) end = undefined
      if (!end && now >= w.until) end = 'expired'
    } else {
      const look = lookAtWatch(w, w.memory, read.snapshot, now)
      events = look.events
      end = look.end
    }
    const page = read?.url ?? `${w.root} #${w.number}`
    const pr = { number: w.number, url: read?.url ?? page, ...(read?.title ? { title: read.title } : {}) }
    // What is held goes out once the wait is over; at the end, everything goes now.
    const say = end ? [...fold.held, ...events] : [...foldOffer(fold, events, now), ...foldFlush(fold, now)]
    if (end) fold.held = []
    if (say.length) {
      const sent = await Promise.resolve(this.deps.wake(w.by, watchMessage(pr, say))).catch(() => false)
      if (!sent) {
        // Not told: held for the next look, which the wait does not hold back.
        fold.held = [...say, ...fold.held]
        fold.lastWakeAt = 0
        if (end) end = undefined
      }
    }
    // Kept with the watch: what was held is not lost with the app.
    if (fold.held.length) w.held = [...fold.held]
    else delete w.held
    // Now, not once the round is over: other repositories may take long to answer, and the app gone meanwhile would tell it again.
    if (say.length) this.keep()
    if (end) {
      if (end !== 'ended') await Promise.resolve(this.deps.wake(w.by, watchEndMessage(pr, end), true)).catch(() => false)
      this.list = this.list.filter((x) => x !== w)
      this.folds.delete(w.id)
      try {
        this.deps.ended?.(w, end)
      } catch (err) {
        console.warn('Oyakata could not close a pull request watch:', err)
      }
    }
  }

  private drop(before: number): boolean {
    if (this.list.length === before) return false
    this.keep()
    this.arm()
    return true
  }

  /** The timer runs only while there is a watch. */
  private arm(): void {
    if (!this.list.length) return this.stop()
    if (this.timer) return
    this.timer = setInterval(() => void this.look(), WATCH_LOOK_MS)
    this.timer.unref?.()
  }

  private keep(): void {
    if (!this.file) return
    try {
      writeFileInPlaceSync(this.file, JSON.stringify({ version: FILE_VERSION, watches: [...this.list, ...this.unread] }))
    } catch (err) {
      console.warn('Oyakata could not keep the pull requests watched:', err)
    }
  }
}

/**
 * Whether a pull request's head is work of this computer: on one of its branches. A commit it does not
 * have at all (the usual case of someone else's push: nobody fetched it) is not. Undefined when git
 * cannot be asked, so that nobody is taken for someone else for want of an answer.
 */
export async function headOfOurs(run: (args: string[]) => Promise<{ ok: boolean; out: string }>, head: string): Promise<boolean | undefined> {
  if (!/^[0-9a-f]{7,64}$/.test(head)) return undefined
  if (!(await run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).ok) return undefined
  if (!(await run(['cat-file', '-e', `${head}^{commit}`])).ok) return false
  const on = await run(['branch', '--contains', head])
  return on.ok ? on.out.trim() !== '' : undefined
}
