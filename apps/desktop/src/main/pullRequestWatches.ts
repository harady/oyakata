// The pull requests bots and scheduled tasks asked to be woken for, kept in the data folder through
// a restart, and looked at every couple of minutes while there is any. What a look decides is in the
// core (pullRequestWatch.ts); this keeps the list, reads each repository once per round, and wakes.
// Nothing runs while no watch is kept: no timer, no read.

import {
  foldFlush,
  foldOffer,
  isBotId,
  lookAtWatch,
  newWatchMemory,
  noteReadFailure,
  watchEndMessage,
  watchMessage,
  watchUntil,
  PULL_REQUEST_SIGNALS,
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

/** Who a watch wakes: a bot (its ID), or a scheduled task (`task:` and its ID). */
export const taskWatcher = (taskId: string): string => `task:${taskId}`
export const taskOfWatcher = (by: string): string | undefined => (/^task:[\w-]{1,64}$/.test(by) ? by.slice(5) : undefined)
export const isWatcher = (by: unknown): by is string => isBotId(by) || (typeof by === 'string' && taskOfWatcher(by) !== undefined)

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
}

/** What a read of one pull request gave: the snapshot with its title and page, or nothing when it could not be read. */
export type WatchRead = { snapshot: PullRequestSnapshot; title?: string; url: string } | null

export interface WatchDeps {
  now: () => number
  /** Reads the pull requests of one repository, all in one round; a number missing from the answer could not be read. */
  read: (root: string, numbers: number[]) => Promise<Map<number, WatchRead>>
  /** Wakes the bot with the text; false when it cannot be woken now (it is tried again at the next look). */
  wake: (by: string, text: string) => boolean | Promise<boolean>
  /** A watch is over (the pull request ended, or the watch did), after what it had to say was sent. */
  ended?: (watch: StoredWatch, why: WatchEnd) => void
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const ints = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isSafeInteger(n)) : [])
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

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
  }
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
  }
}

export class PullRequestWatches {
  private list: StoredWatch[] = []
  private readonly folds = new Map<string, WakeFold>()
  private timer: ReturnType<typeof setInterval> | null = null
  private looking = false
  private file: string | null = null

  private readonly deps: WatchDeps

  constructor(deps: WatchDeps) {
    this.deps = deps
  }

  /** Takes up again what was kept in `file`; the watches that ran out meanwhile are looked at once more and end. */
  restore(file: string, exists: (by: string) => boolean): void {
    this.file = file
    let raw: unknown
    try {
      raw = readJsonKeepingUnreadable(file)
    } catch {
      return
    }
    const kept = isRecord(raw) && Array.isArray(raw.watches) ? raw.watches : []
    this.list = kept.flatMap((w) => {
      const watch = parseWatch(w)
      return watch && exists(watch.by) ? [watch] : []
    })
    this.arm()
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
    }
  }

  private async decide(w: StoredWatch, read: WatchRead): Promise<void> {
    const now = this.deps.now()
    const fold = this.folds.get(w.id) ?? { lastWakeAt: 0, held: [] }
    this.folds.set(w.id, fold)
    let end: WatchEnd | undefined
    let events: PullRequestEvent[] = []
    if (!read) {
      end = noteReadFailure(w.memory)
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
    if (end) {
      if (end !== 'ended') await Promise.resolve(this.deps.wake(w.by, watchEndMessage(pr, end))).catch(() => false)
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
      writeFileInPlaceSync(this.file, JSON.stringify({ version: 1, watches: this.list }))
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
