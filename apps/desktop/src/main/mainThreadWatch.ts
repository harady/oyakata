// Tells the app's log when the main process is held up: by one long piece of work (always one of
// three seconds or more; one of one to three seconds only when it ends past a look's due time by a
// second or more, as looks are two seconds apart), or kept busy nearly all the time for a while by
// many small ones (a page asking for the same thing over and over). Either way its windows stop
// answering, and on Windows one cannot even be moved: Windows moves a window through the thread
// that made it, which is this one, so the mouse is held with it. What the work was is not known
// here; `oyakata debug profile` measures that. A hold's line says what it can to tell a slow computer
// from work of the app's own: the thread's CPU meanwhile, how long it waited for the files the app
// keeps (those written and read through fileInPlace.ts, no others), the longest of the calls timed
// with slowCalls.ts (the pages' requests, programs started, notifications, the taskbar's badge),
// how late another thread of the app was (otherThread.ts), and the computer's free memory and
// processors, read just after and only then.
//
// Looked at every few seconds, from the thread's CPU time: Electron's main process runs its
// Node event loop inside Chromium's, so Node's own measure of how busy the loop is reads nothing.
// The process's CPU time would count its workers too, which read long conversations for many
// seconds after a start while the windows go on answering.

import type { SystemRoom } from '@oyakata/core'
import { readSystemRoom } from './goOnTurns.ts'
import { takeFileWaits, type FileWaits } from './fileInPlace.ts'
import { takeLongestCall, type SlowCall } from '../shared/slowCalls.ts'
import { lookAtMemory } from './lowMemory.ts'
import { watchFromAnotherThread } from './otherThread.ts'

/** How often it is looked at. */
const EVERY_MS = 2000
/**
 * A look this much later than due: the thread was held up by one piece of work, of at least this
 * long (it may have begun up to EVERY_MS before the look was due: up to that much longer).
 */
const HELD_MS = 1000
/** The share of one core the thread used for a look to count as busy. */
const BUSY_SHARE = 0.8
/** Busy for this long without a break is told. */
const BUSY_FOR_MS = 10_000
/** The log is told at most this often of each kind, so that something that keeps on does not fill it. */
const TELL_GAP_MS = 60_000
/** Still busy: told again this often. */
const STILL_BUSY_MS = 5 * 60_000

export class MainThreadWatch {
  private readonly tell: (line: string, held?: boolean) => void
  private busySince: number | null = null
  /** This time of being busy has been told. */
  private busyTold = false
  private toldBusyAt = -Infinity
  private toldHeldAt = -Infinity
  /** Times held up since the log was last told, and the longest of them. */
  private heldUntold = 0
  private heldLongest = 0

  /** `held`: the line is of a hold. */
  constructor(tell: (line: string, held?: boolean) => void) {
    this.tell = tell
  }

  /**
   * One look, at `now`: it came `lateMs` later than due, and the thread used `share` of one
   * core since the last look and waited for `files`; `call` is the longest timed one since then.
   */
  look(now: number, lateMs: number, share: number, files: FileWaits | null = null, call: SlowCall | null = null, otherLateMs: number | null = null): void {
    if (lateMs >= HELD_MS) {
      this.heldUntold++
      this.heldLongest = Math.max(this.heldLongest, lateMs)
      if (now - this.toldHeldAt >= TELL_GAP_MS) {
        const more = this.heldUntold > 1 ? ` (${this.heldUntold} times since the log was last told, the longest ${seconds(this.heldLongest)})` : ''
        this.tell(`The main process was held up for ${seconds(lateMs)}${more}; its own CPU meanwhile ${Math.round(share * 100)}% of a core${filesWaited(files)}${longestCall(call)}${otherThread(otherLateMs)}`, true)
        this.toldHeldAt = now
        this.heldUntold = 0
        this.heldLongest = 0
      }
    }
    if (share < BUSY_SHARE) {
      if (this.busySince !== null && this.busyTold) this.tell(`The main process is no longer busy, after ${seconds(now - this.busySince)}`)
      this.busySince = null
      this.busyTold = false
      return
    }
    this.busySince ??= now - EVERY_MS
    const due = this.busyTold ? this.toldBusyAt + STILL_BUSY_MS : Math.max(this.busySince + BUSY_FOR_MS, this.toldBusyAt + TELL_GAP_MS)
    if (now < due) return
    this.tell(`The main process has been busy for ${seconds(now - this.busySince)} (${Math.round(share * 100)}% of a core lately); its windows answer slowly`)
    this.toldBusyAt = now
    this.busyTold = true
  }
}

const seconds = (ms: number): string => `${Math.round(ms / 100) / 10} s`

/** Said even when it is nothing, which tells as much. */
const filesWaited = (files: FileWaits | null): string =>
  `, waiting for its saved files ${seconds(files?.ms ?? 0)}${files && files.ms >= 50 ? ` (${files.longest} the longest, ${seconds(files.longestMs)})` : ''}`

/** A call shorter than this is not what held the thread for a second. */
const CALL_TOLD_MS = 200

const longestCall = (call: SlowCall | null): string =>
  call && call.ms >= CALL_TOLD_MS ? `, the longest timed call ${seconds(call.ms)} (${call.what})` : ', no timed call of note'

/** Whether only the main thread waited: how late another thread was in the same time. */
const otherThread = (lateMs: number | null): string =>
  lateMs === null ? '' : lateMs >= HELD_MS / 2 ? `, another thread of the app late by ${seconds(lateMs)} too` : ', another thread of the app on time'

/** A hold's line with the computer's room after it; as it is when that cannot be read. */
export async function withRoom(line: string, read: () => Promise<SystemRoom | null> = readSystemRoom): Promise<string> {
  const room = await read().catch(() => null)
  return room ? `${line}; the computer just after: ${room.freeMB} of ${room.totalMB} MB free, processors ${Math.round(room.busy * 100)}% busy` : line
}

/** Who was at the computer: a hold with the screen off or locked is one nobody waited through. */
export const lastInput = (state: string, idleSeconds: number): string =>
  `; no input for ${Math.round(idleSeconds)} s${state === 'locked' ? ', the screen locked' : ''}`

/** Starts looking; returns how to stop. `person` says who was at the computer, asked at a hold. */
export function watchMainThread(person: () => string = () => '', tell: (line: string) => void = (line) => console.warn(line)): () => void {
  const watch = new MainThreadWatch((line, held) => (held ? void withRoom(line + person()).then(tell) : tell(line)))
  let at = performance.now()
  let cpu = process.threadCpuUsage()
  const other = watchFromAnotherThread()
  const timer = setInterval(() => {
    const now = performance.now()
    const used = process.threadCpuUsage(cpu)
    cpu = process.threadCpuUsage()
    watch.look(Date.now(), now - at - EVERY_MS, (used.user + used.system) / 1000 / Math.max(now - at, 1), takeFileWaits(), takeLongestCall(), other.takeLate())
    at = now
    lookAtMemory()
  }, EVERY_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    void other.stop()
  }
}
