// When each run of a scheduled task ran, for the rows of runs that share their name with another (each
// run may make a session, named after the task): the day, by this computer's clock, with the year when
// it is another one; the time where two of a name ran that day.

import type { Session } from '@oyakata/core'

/** `localeOf` is asked only when there is a time to say: making out the system's own takes the page over 10 ms the first time. */
export function runTimes(sessions: readonly Session[], localeOf: () => string | undefined, now = Date.now()): ReadonlyMap<string, string> {
  const named = new Map<string, Session[]>()
  for (const s of sessions) {
    if (!s.scheduledTask || s.archived) continue
    const same = named.get(s.title)
    if (same) same.push(s)
    else named.set(s.title, [s])
  }
  const said = new Map<string, string>()
  // Made once: each makes sense of the language anew.
  let formats: { day: Intl.DateTimeFormat; older: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | undefined
  const thisYear = new Date(now).getFullYear()
  for (const same of named.values()) {
    if (same.length < 2) continue
    if (!formats) {
      const locale = localeOf()
      formats = {
        day: new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' }),
        older: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric' }),
        time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
      }
    }
    const at = same.map((s) => new Date(s.createdAt))
    const days = at.map((d) => d.setHours(0, 0, 0, 0))
    const onDay = new Map<number, number>()
    for (const day of days) onDay.set(day, (onDay.get(day) ?? 0) + 1)
    same.forEach((s, i) => {
      const format = onDay.get(days[i]!)! > 1 ? formats!.time : at[i]!.getFullYear() === thisYear ? formats!.day : formats!.older
      said.set(s.id, format.format(s.createdAt))
    })
  }
  return said
}
