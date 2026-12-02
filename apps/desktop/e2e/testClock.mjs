/** Moves the test app's main-process wall clock forward without changing its timers. */
export function advanceMainTime(app, milliseconds) {
  return app.evaluate((_electron, elapsed) => {
    const now = Date.now
    Date.now = () => now() + elapsed
  }, milliseconds)
}

/** Ages timestamps in this renderer while its real polling and input timers keep running. */
export function advancePageTime(page, milliseconds) {
  return page.evaluate((elapsed) => {
    const now = Date.now
    Date.now = () => now() + elapsed
  }, milliseconds)
}
