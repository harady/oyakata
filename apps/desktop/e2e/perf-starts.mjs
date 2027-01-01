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

/** What the app's log says as it opens another window in the place of one never drawn (see main/notDrawn.ts). */
export const MADE_ANEW_SAID = 'A window that was never drawn is made anew'

/**
 * A start whose page went before it was there. With its window made anew, it is one that hung as well: an
 * app that does not make one anew waits on with the same empty window. Else null, and what is known of it
 * is told to `say`: whether the app ended and how, what it printed last and the end of its log.
 */
export function startWithoutPage({ start, ended, windows, printed, log }, say = console.error) {
  if (log?.includes(MADE_ANEW_SAID)) return new HungStart({ start, windowMadeAnew: true })
  const last = (text, lines) => (text ?? '').trimEnd().split(/\r?\n/).slice(-lines).join('\n') || '(nothing)'
  say(`The page of a start (${start}) went. The app ${ended ? `ended: exit code ${ended.code}, signal ${ended.signal}` : 'runs on'}, with ${windows} window(s).`)
  say(`What it printed last:\n${last(printed, 10)}`)
  say(`The end of its log:\n${last(log, 20)}`)
  return null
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
