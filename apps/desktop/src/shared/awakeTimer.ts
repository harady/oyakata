// Waits that give something up, or settle it for good, when they run out, on a computer that may
// sleep meanwhile. A laptop shut while something waits sleeps for minutes or hours; on waking, every
// wait it slept through is past due at once, and would give up, for time nobody was there, before
// what it waited for (a process its host was starting, an agent drawing its screen) has had a
// moment of its own: they all woke together. Such a wait starts again, whole, from the wake.
//
// A sleep is known by the wall clock, which goes on while the computer sleeps: a wait that runs out
// this much past due, or a wait's ticks this far apart, slept through it. The app held up as long
// (a stopped process, a page whose timers the system slows down while it is hidden) counts the same.
// A page's ticks are this late every time once its window has been hidden for a few minutes (they
// come once a minute): a wait there leaves the late time out of what it counts, and changes nothing
// else (see terminalFirstMessage.ts).

/** A wait's end, or its ticks, this much late: the computer slept (or the app was stopped) meanwhile. */
export const SLEPT_MS = 5000

/** Whether `gap` (between a wait's ticks, or past its due time) is a sleep: see SLEPT_MS. */
export const sleptThrough = (gap: number): boolean => gap >= SLEPT_MS

/**
 * Calls `done` after `ms` the computer was awake for: a wait it slept through starts again, whole,
 * from the wake. Returns how to stop it.
 */
export function awakeTimeout(done: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout>
  const wait = (): void => {
    const due = Date.now() + ms
    timer = setTimeout(() => (sleptThrough(Date.now() - due) ? wait() : done()), ms)
  }
  wait()
  return () => clearTimeout(timer)
}
