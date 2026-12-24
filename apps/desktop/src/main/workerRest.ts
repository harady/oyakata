// A worker that stops over and over, with nothing passed on in between, is not started at once each
// time: it rests first. What stops it may pass (the memory it needs is there again, the other machine
// is less busy), so it is tried again after a while, however often it stopped.

/** Stopped this many times in a row, it rests before it is started again. */
const FAILURES_MAX = 5
const REST_MS = 60_000
const REST_MOST_MS = 10 * 60_000

/** How long a worker that stopped so many times in a row rests: none at first, then a minute, and twice as long each time, to ten. */
export function workerRest(failures: number): number {
  return failures < FAILURES_MAX ? 0 : Math.min(REST_MOST_MS, REST_MS * 2 ** (failures - FAILURES_MAX))
}
