// A limit on how long the updater waits for a server that says nothing.
//
// electron-updater sets its own limit on a request's "socket" event, which Electron's requests do
// not emit: a server or proxy that takes the connection and never answers would leave "Checking"
// up for good, with no later check. This stands in for that part: the time starts again with
// every piece that arrives, so a slow download that keeps coming is not cut off.

interface Events {
  on(event: string, listener: () => void): unknown
}

interface Request {
  on(event: string, listener: (value?: unknown) => void): unknown
  abort(): void
}

export function endWhenSilent(request: Request, fail: (error: Error) => void, ms: number): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  const wait = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      // Said before the request is ended, so this is the reason that is kept.
      fail(new Error('Request timed out'))
      request.abort()
    }, ms)
  }
  wait()
  request.on('response', (response) => {
    wait()
    const answer = response as Events
    answer.on('data', wait)
    answer.on('end', stop)
    answer.on('error', stop)
    answer.on('aborted', stop)
  })
  for (const event of ['error', 'abort', 'redirect']) request.on(event, stop)
}
