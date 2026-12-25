// Agents' own programs, taken out of Windows' power throttling. Windows keeps a program without a
// window to the slow cores of a processor that has fast and slow ones, and behind whatever fills
// those (other agents' builds), with the fast ones idle. Out of it, an agent runs on a fast core. It
// is still below normal priority (see shared/sessionPriority.ts), so the person's work goes first;
// what it starts (builds, tests) is not taken out with it, nor the shell it may run in. While Windows'
// battery saver is on, they are left as Windows has them.
//
// It is set from outside (launcher/pace.cs), as a program starts: a running program follows at
// once. So the session host has no part in it, whatever its version. The program that sets it reads
// the battery saver each time. The system tells the app nothing of it: it is looked at now and then,
// more often on battery, where the system turns it on by itself. Agents that run on after the app has
// quit stay as they were set until it is open again.
//
// Windows gives the process ID of a program that has ended to another one. So each is set only where
// the program of that ID started before the app was told that the agent runs.

import { execFileHidden } from '../shared/hiddenChild.ts'

/** An agent's program: its process ID, and when the app was told that it runs (ms): one started later is another. */
export interface PacedAgent {
  pid: number
  toldAt: number
}

/** Sets these as the battery saver allows; resolves once done, whether or not it could be. */
export type SetPace = (agents: PacedAgent[]) => Promise<void>

/**
 * When a program just started is looked at again: some agents are started by another program (npm's
 * `node codex.js`), and come a moment after it, later on a busy computer.
 */
const AGAIN_MS = [5_000, 30_000]
/** How often the battery saver is looked at, on battery and plugged in (where the person may have it on too). */
export const ON_BATTERY_MS = 60_000
export const PLUGGED_IN_MS = 5 * 60_000

/** Unref'd: neither holds the app open. */
export interface Timers {
  later(then: () => void, ms: number): void
  every(then: () => void, ms: number): () => void
  now(): number
}

const systemTimers: Timers = {
  later: (then, ms) => void setTimeout(then, ms).unref(),
  every: (then, ms) => {
    const timer = setInterval(then, ms).unref()
    return () => clearInterval(timer)
  },
  now: () => Date.now(),
}

/** Keeps the agents running on this computer at the pace they may have. */
export class AgentPace {
  /** By process ID, when each was told to run. */
  private readonly running = new Map<number, number>()
  /** The change being made, and those to be made after it (null: every one running). */
  private busy: Promise<void> | null = null
  private next: Set<number> | null = new Set()
  private stopWatching: (() => void) | null = null
  private readonly set: SetPace
  private readonly timers: Timers

  constructor(set: SetPace, timers: Timers = systemTimers) {
    this.set = set
    this.timers = timers
  }

  /** An agent's program runs from now on, started or taken up. */
  started(pid: number): void {
    if (!Number.isSafeInteger(pid) || pid <= 0) return
    this.running.set(pid, this.timers.now())
    this.look(pid)
    for (const ms of AGAIN_MS) this.timers.later(() => this.look(pid), ms)
  }

  ended(pid: number): void {
    this.running.delete(pid)
  }

  /** The computer is on battery from now on, or plugged in. */
  power(onBattery: boolean): void {
    this.lookAtAll()
    this.stopWatching?.()
    this.stopWatching = this.timers.every(() => this.lookAtAll(), onBattery ? ON_BATTERY_MS : PLUGGED_IN_MS)
  }

  /** Every one running is set again: the battery saver may have changed. */
  lookAtAll(): void {
    this.next = null
    this.go()
  }

  private look(pid: number): void {
    this.next?.add(pid)
    this.go()
  }

  /** One change at a time; those asked for meanwhile are made in one after it (many sessions start at once). */
  private go(): void {
    if (this.busy) return
    const agents = [...this.running].flatMap(([pid, toldAt]) => (!this.next || this.next.has(pid) ? [{ pid, toldAt }] : []))
    this.next = new Set()
    if (!agents.length) return
    this.busy = this.set(agents)
      .catch(() => {})
      .then(() => {
        this.busy = null
        if (this.next === null || this.next.size) this.go()
      })
  }

  /** Resolves once every change asked for so far is made. */
  async settled(): Promise<void> {
    while (this.busy) await this.busy
  }
}

/**
 * Sets the pace with the program built with the app (`program`; see launcher/pace.cs), which also
 * looks for programs of these `names` under what was started. `as`: 'look', but for checks.
 */
export function paceWith(program: string, names: string[], as = 'look'): SetPace {
  let told = false
  return (agents) =>
    new Promise((resolve) => {
      execFileHidden(program, [as, names.join(','), ...agents.map(({ pid, toldAt }) => `${pid}@${toldAt}`)], { timeout: 30_000 }, (error) => {
        if (error && !told) {
          told = true
          console.warn('Agents stay at the pace Windows gives them:', error.message)
        }
        resolve()
      })
    })
}
