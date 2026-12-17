/** Moves the test app's main-process wall clock forward without changing its timers. */
export function advanceMainTime(app, milliseconds) {
  return app.evaluate((_electron, elapsed) => {
    const now = Date.now
    Date.now = () => now() + elapsed
  }, milliseconds)
}

/**
 * From here on, the main process's own waits of exactly these lengths are shorter: `{ 10_000: 3_000 }`.
 * All others keep their time, as do those begun before; `{}` puts them back.
 */
export function shortenMainWaits(app, waits) {
  return app.evaluate((_electron, shorter) => {
    const real = (globalThis.oyakataTestRealTimeout ??= globalThis.setTimeout)
    globalThis.setTimeout = Object.defineProperties((fn, ms, ...args) => real(fn, shorter[ms] ?? ms, ...args), Object.getOwnPropertyDescriptors(real))
  }, waits)
}

/** Ages timestamps in this renderer while its real polling and input timers keep running. */
export function advancePageTime(page, milliseconds) {
  return page.evaluate((elapsed) => {
    const now = Date.now
    Date.now = () => now() + elapsed
  }, milliseconds)
}
