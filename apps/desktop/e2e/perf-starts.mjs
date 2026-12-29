/** A start that never came to its end: what its window showed then. */
export class HungStart extends Error {
  constructor(seen) {
    super(`The app was not there in time: ${JSON.stringify(seen)}`)
    this.seen = seen
  }
}

/** Does `work`, once more when a start in it hung. Each one that hung is told to `note`, the second too. */
export async function onceMoreIfHung(work, note) {
  for (let again = true; ; again = false) {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof HungStart)) throw error
      note(error.seen)
      if (!again) throw error
    }
  }
}

/** Whether a page is whole and is drawn, for a start whose page was waited for in vain. */
export async function whatItShows(app, page) {
  const within = (promise) => Promise.race([promise, new Promise((done) => setTimeout(done, 8000, 'no answer'))]).catch(() => 'no answer')
  const shown = await within(page.evaluate(async () => {
    const framesInASecond = await new Promise((done) => {
      let n = 0
      const tick = () => {
        n++
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      setTimeout(() => done(n), 1000)
    })
    return { framesInASecond, page: document.readyState, visibility: document.visibilityState, sessions: document.querySelectorAll('.sidebar .session').length, terminal: !!document.querySelector('.pane .xterm') }
  }))
  const windows = await within(app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), loading: w.webContents.isLoading(), crashed: w.webContents.isCrashed() }))))
  return { shown, windows }
}
