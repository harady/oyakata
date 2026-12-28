// How long the calls that may hold the thread took: a hold with little CPU used was a wait for
// something, and the hold's line in the log names the longest of these (mainThreadWatch.ts). Timed
// where the calls are made anyway, with no timer of its own.

export interface SlowCall { what: string; ms: number }

let longest: SlowCall | null = null

/** Runs `call`, timing it. Only what runs before it returns counts: a promise is not waited for. */
export function timed<T>(what: string, call: () => T): T {
  const from = performance.now()
  try {
    return call()
  } finally {
    const ms = performance.now() - from
    if (!longest || ms > longest.ms) longest = { what, ms }
  }
}

/** The longest call since this was last asked; null for none. */
export function takeLongestCall(): SlowCall | null {
  const call = longest
  longest = null
  return call
}

/** Has every request of a page (ipcMain.handle) timed under its channel's name. For before they are registered. */
export function timeRequests<E, A extends unknown[]>(ipc: { handle(channel: string, listener: (event: E, ...args: A) => unknown): void }): void {
  const handle = ipc.handle.bind(ipc)
  ipc.handle = (channel, listener) => handle(channel, (event, ...args) => timed(channel, () => listener(event, ...args)))
}
