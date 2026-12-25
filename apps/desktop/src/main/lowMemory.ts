// Says when the computer is about to run out of memory, while there is still time to stop a session
// or close a program: once it is out, every window stops answering, this one too. Nothing is stopped
// by itself. Not on a Mac: it moves what does not fit to its disk and goes on, slower, with about as
// much free as before, and has a window of its own for when that no longer helps. Looked at with the
// main thread (see mainThreadWatch.ts), so no timer of its own.

import { freemem, totalmem } from 'node:os'

const MB = 2 ** 20
/** Low under this share of the memory, and never above LOW_MOST_MB: a computer with much of it has room left at the same share. */
const LOW_SHARE = 0.1
const LOW_MOST_MB = 8192
/** Low at this many looks in a row: a program that takes much for a moment and gives it back is not told of. */
const LOW_LOOKS = 2
/** No longer low once this many times the line is free, for ENOUGH_MS: it does not come and go around the line. */
const ENOUGH = 1.5
const ENOUGH_MS = 30_000

/** The free memory, in MB, under which the computer is low on it. */
export const lowLine = (totalMB: number): number => Math.min(LOW_MOST_MB, totalMB * LOW_SHARE)

export class LowMemory {
  low = false
  private looksLow = 0
  private enoughSince: number | null = null

  /** One look; whether `low` changed. */
  look(now: number, freeMB: number, totalMB: number): boolean {
    const line = lowLine(totalMB)
    if (!this.low) {
      this.looksLow = freeMB < line ? this.looksLow + 1 : 0
      if (this.looksLow < LOW_LOOKS) return false
      this.low = true
      this.looksLow = 0
      this.enoughSince = null
      return true
    }
    if (freeMB < line * ENOUGH) this.enoughSince = null
    else this.enoughSince ??= now
    if (this.enoughSince === null || now - this.enoughSince < ENOUGH_MS) return false
    this.low = false
    return true
  }
}

const watch = new LowMemory()
const listeners = new Set<(low: boolean) => void>()

export const memoryIsLow = (): boolean => watch.low

/** Tells `listener` when the computer gets low on memory, and when it has enough again. */
export function onLowMemory(listener: (low: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function lookAtMemory(now = Date.now(), freeMB = freemem() / MB, totalMB = totalmem() / MB): void {
  if (process.platform === 'darwin' || !watch.look(now, freeMB, totalMB)) return
  console.warn(`The computer ${watch.low ? 'is low on memory' : 'has enough memory again'}: ${Math.round(freeMB)} of ${Math.round(totalMB)} MB free`)
  for (const listener of listeners) listener(watch.low)
}
