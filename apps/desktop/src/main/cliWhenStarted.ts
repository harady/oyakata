/** How long a request of the `oyakata` command waits for its session's start to be through (see whenStarted). */
export const CLI_START_WAIT_MS = 10_000

/**
 * An agent can run the `oyakata` command as soon as it starts, so its request can come before the
 * app is through starting its session, which the app does not run yet. Taken once that start is
 * through, whichever way it went; when it is not, in time, the request is taken as it is (and
 * refused, as one from a session the app does not run). Nothing starting: taken at once.
 */
export function whenStarted(pending: Promise<unknown> | undefined, ms = CLI_START_WAIT_MS): Promise<void> {
  if (!pending) return Promise.resolve()
  return new Promise((done) => {
    const timer = setTimeout(done, ms)
    const through = (): void => {
      clearTimeout(timer)
      done()
    }
    pending.then(through, through)
  })
}
