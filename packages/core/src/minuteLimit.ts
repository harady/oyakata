// How many times a minute something may be done, by one session and by all together (messages sent,
// sessions started, questions asked), so that a loop of agents cannot flood the app.

export interface MinuteLimits {
  perSession: number
  overall: number
  withinMs: number
}

/** One done: when (milliseconds since 1970), and the session it is counted for. */
export interface Counted {
  at: number
  by: string
}

/** Those that still count. The clock put back a little loses none; one counted far later than now (put back by more) does not hold anything up for as long. */
export function counting(recent: readonly Counted[], now: number, limits: MinuteLimits): Counted[] {
  return recent.filter((r) => Math.abs(now - r.at) < limits.withinMs)
}

/**
 * When each of those waiting (the first first) may be done, given what was done lately: as soon as
 * both numbers allow it. One whose own session is at its number lets others by; all that one session
 * has waiting stay in their order.
 */
export function minuteTimes(recent: readonly Counted[], waiting: readonly string[], now: number, limits: MinuteLimits): number[] {
  const times: number[] = []
  let done = counting(recent, now, limits)
  let left = waiting.map((by, i) => ({ by, i }))
  for (let at = now; left.length; at = Math.min(...done.map((r) => r.at + limits.withinMs))) {
    done = counting(done, at, limits)
    left = left.filter(({ by, i }) => {
      if (done.length >= limits.overall || done.filter((r) => r.by === by).length >= limits.perSession) return true
      done.push({ at, by })
      times[i] = at
      return false
    })
  }
  return times
}

/** A while as it is said: "about 18 seconds". */
export function aboutSeconds(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000))
  return `about ${seconds} second${seconds === 1 ? '' : 's'}`
}

/**
 * Why one more may not be done now, or null when it may: which number is reached, and when there is
 * room again. `own` and `all` say what was done, after the number ("this session has sent 3 messages").
 */
export function minuteRefusal(recent: readonly Counted[], by: string, now: number, limits: MinuteLimits, say: { own: string; all: string }): string | null {
  const wait = minuteTimes(recent, [by], now, limits)[0]! - now
  if (wait <= 0) return null
  const own = counting(recent, now, limits).filter((r) => r.by === by).length >= limits.perSession
  return `oyakata: ${own ? say.own : say.all} in the last minute (at most ${limits.perSession} from one session and ${limits.overall} from all together); try again in ${aboutSeconds(wait)}`
}
