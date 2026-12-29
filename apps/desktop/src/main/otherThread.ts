// A thread of its own that only sleeps and notes how late it wakes. When the main thread was held
// up, it tells the two cases apart: this thread on time, and the main thread alone waited; this one
// late too, and the whole app (or the computer) was not running.
import { Worker } from 'node:worker_threads'

const SLEEP_MS = 500

// Kept as text, so that the build has no second file to carry.
const SLEEPER = `
const { workerData } = require('node:worker_threads')
const worst = new Int32Array(workerData.shared, 0, 1)
const never = new Int32Array(new SharedArrayBuffer(4))
let last = performance.now()
for (;;) {
  Atomics.wait(never, 0, 0, workerData.sleep)
  const now = performance.now()
  const late = Math.round(now - last - workerData.sleep)
  if (late > Atomics.load(worst, 0)) Atomics.store(worst, 0, late)
  last = now
}
`

/** Starts it; returns how late it was at its worst since last asked (null when it is not running). */
export function watchFromAnotherThread(): { takeLate: () => number | null; stop: () => Promise<unknown> } {
  const shared = new SharedArrayBuffer(4)
  const worst = new Int32Array(shared)
  let running = true
  const worker = new Worker(SLEEPER, { eval: true, workerData: { shared, sleep: SLEEP_MS } })
  worker.on('error', () => { running = false })
  worker.on('exit', () => { running = false })
  worker.unref()
  return {
    takeLate: () => (running ? Atomics.exchange(worst, 0, 0) : null),
    stop: () => worker.terminate(),
  }
}
