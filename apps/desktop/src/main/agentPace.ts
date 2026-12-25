// Agents' own programs, taken out of Windows' power throttling. Windows keeps a program without a
// window to the slow cores of a processor that has fast and slow ones, and behind whatever fills
// those (other agents' builds), with the fast ones idle. Out of it, an agent runs on a fast core. It
// is still below normal priority (see shared/sessionPriority.ts), so the person's work goes first;
// what it starts (builds, tests) is not taken out with it. While Windows' battery saver is on, they
// are left as Windows has them.
//
// It is set from outside (launcher/pace.cs), as a program starts: a running program follows at
// once. So the session host has no part in it, whatever its version. The program that sets it reads
// the battery saver each time; the system tells the app nothing of it, but turns it on by itself only
// on battery, as it runs low: there it is looked at every minute.

import { execFileHidden } from '../shared/hiddenChild.ts'

/** Sets the programs `pids` as the battery saver allows; resolves once done, whether or not it could be. */
export type SetPace = (pids: number[]) => Promise<void>

/**
 * When a program just started is looked at again: some agents are started by another program (npm's
 * `node codex.js`), and come a moment after it, later on a busy computer.
 */
const AGAIN_MS = [5_000, 30_000]
/** How often the battery saver is looked at on battery. */
const ON_BATTERY_MS = 60_000

/** Unref'd: neither holds the app open. */
export interface Timers {
  later(then: () => void, ms: number): void
  every(then: () => void, ms: number): () => void
}

const systemTimers: Timers = {
  later: (then, ms) => void setTimeout(then, ms).unref(),
  every: (then, ms) => {
    const timer = setInterval(then, ms).unref()
    return () => clearInterval(timer)
  },
}

/** Keeps the agents running on this computer at the pace they may have. */
export class AgentPace {
  private readonly running = new Set<number>()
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
    if (!Number.isSafeInteger(pid) || pid <= 0 || this.running.has(pid)) return
    this.running.add(pid)
    this.look(pid)
    for (const ms of AGAIN_MS) this.timers.later(() => this.look(pid), ms)
  }

  ended(pid: number): void {
    this.running.delete(pid)
  }

  /** The computer is on battery from now on, or plugged in. */
  power(onBattery: boolean): void {
    this.lookAtAll()
    if (onBattery) this.stopWatching ??= this.timers.every(() => this.lookAtAll(), ON_BATTERY_MS)
    else {
      this.stopWatching?.()
      this.stopWatching = null
    }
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
    const pids = [...this.running].filter((pid) => !this.next || this.next.has(pid))
    this.next = new Set()
    if (!pids.length) return
    this.busy = this.set(pids)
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
 * looks for `agents` (their programs' names) under what was started. `as`: 'look', but for checks.
 */
export function paceWith(program: string, agents: string[], as = 'look'): SetPace {
  let told = false
  return (pids) =>
    new Promise((resolve) => {
      execFileHidden(program, [as, agents.join(','), ...pids.map(String)], { timeout: 30_000 }, (error) => {
        if (error && !told) {
          told = true
          console.warn('Agents stay at the pace Windows gives them:', error.message)
        }
        resolve()
      })
    })
}
