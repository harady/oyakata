// A thread of its own that only sleeps and notes how late it wakes. When the main thread was held
// up, it tells the two cases apart: this thread on time, and the main thread alone waited; this one
// late too, and the whole app (or the computer) was not running.
//
// Of its own, as the app's other workers are stopped when they have nothing to do, which is when
// holds with no work of the app's own have been seen.
import { Worker } from 'node:worker_threads'

const SLEEP_MS = 500

// Kept as text, so that the build has no second file to carry. In the shared numbers: the worst
// lateness in ms, and when it last woke (process.hrtime, the same clock in both threads).
const SLEEPER = `
const { workerData } = require('node:worker_threads')
const shared = new BigInt64Array(workerData.shared)
const never = new Int32Array(new SharedArrayBuffer(4))
let last = process.hrtime.bigint()
Atomics.store(shared, 1, last)
for (;;) {
  Atomics.wait(never, 0, 0, workerData.sleep)
  const now = process.hrtime.bigint()
  const late = (now - last) / 1000000n - BigInt(workerData.sleep)
  if (late > Atomics.load(shared, 0)) Atomics.store(shared, 0, late)
  Atomics.store(shared, 1, now)
  last = now
}
`

/**
 * How late it was at its worst. Right after the whole app stalled, the main thread may ask before
 * this one has woken: how long it is overdue by then counts too. Null before its first beat.
 */
export function lateness(worstMs: number, lastBeatNs: bigint, nowNs: bigint): number | null {
  if (!lastBeatNs) return null
  return Math.max(worstMs, Number((nowNs - lastBeatNs) / 1_000_000n) - SLEEP_MS)
}

/** Starts it; `takeLate` says how late it was at its worst since last asked (null when not running). */
export function watchFromAnotherThread(): { takeLate: () => number | null; stop: () => Promise<unknown> } {
  const shared = new BigInt64Array(new SharedArrayBuffer(16))
  let running = true
  const worker = new Worker(SLEEPER, { eval: true, workerData: { shared: shared.buffer, sleep: SLEEP_MS }, resourceLimits: { maxYoungGenerationSizeMb: 1, maxOldGenerationSizeMb: 8 } })
  worker.on('error', () => { running = false })
  worker.on('exit', () => { running = false })
  worker.unref()
  return {
    takeLate: () => {
      if (!running) return null
      const worst = Number(Atomics.exchange(shared, 0, 0n))
      return lateness(worst, Atomics.load(shared, 1), process.hrtime.bigint())
    },
    stop: () => worker.terminate(),
  }
}
