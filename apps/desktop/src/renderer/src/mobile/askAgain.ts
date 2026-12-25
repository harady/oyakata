// A request whose answer was lost with the connection (the phone's screen went off meanwhile) is
// asked again, for what the computer does once however often it is asked.

/** The waits before each time it is asked again: about twenty seconds in all. */
export const ASK_AGAIN_MS = [250, 500, 1_000, 2_000, 4_000, 5_000, 5_000, 5_000]

/** What `ask` gives once an answer came; 'lost' when none did, however often it was asked. `wait` may end early (see linkWatch.ts's pause). */
export async function askAgain<T>(ask: () => Promise<T | 'lost'>, wait: (ms: number) => Promise<void>, signal?: AbortSignal): Promise<T | 'lost'> {
  for (const ms of ASK_AGAIN_MS) {
    const answer = await ask()
    if (answer !== 'lost' || signal?.aborted) return answer
    await wait(ms)
    if (signal?.aborted) return 'lost'
  }
  return ask()
}
