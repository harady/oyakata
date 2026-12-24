import { entries } from './terminalState'
import type { GoOnCause } from './terminalTypes'

// Sessions whose agent was in the middle of a turn when the app went away (quit, update,
// crash), or when the session host was restarted from the app: each is asked once to continue when
// it is resumed, told what was restarted. The main process keeps the list of the first from the
// statuses, and keeps the computer awake while agents work.
let interruptedAtStart: Promise<Map<string, GoOnCause>> | null = null
const interrupted = () =>
  (interruptedAtStart ??= window.oyakata.workingAtStart().then(
    (ids) => new Map<string, GoOnCause>(ids.map((id) => [id, 'app'])),
    () => new Map<string, GoOnCause>(),
  ))
/** What cut a session's turn short when it last stopped, if anything did; told once per session. */
export async function wasInterrupted(sessionId: string): Promise<GoOnCause | null> {
  const cut = await interrupted()
  const cause = cut.get(sessionId) ?? null
  cut.delete(sessionId)
  return cause
}

/** Sessions whose turn to be asked to go on is asked about now, and those given it, and when, to be asked when next ready. */
const goOnAsking = new Set<string>()
const goOnGiven = new Map<string, number>()
/** Those not to be asked at all: started on another machine than the one they were cut off on. */
const goOnNever = new Set<string>()
/** When each session's go-on began to wait (the app's start of it), for the longest wait for room. */
export const goOnSince = new Map<string, number>()
/**
 * A turn given and not taken this soon (the session no longer ready by then) is asked for again:
 * another may have been given its own since. Kept for most of the gap main leaves after a turn
 * (GO_ON_GAP_MS, 30 s), in which no other is given its own, so a screen slow to settle does not
 * cost the turn (and the 30 s everyone else then waits for nothing).
 */
const GO_ON_GIVEN_MS = 25_000
/** How often a chat-only one waiting looks whether its turn has come. */
export const GO_ON_LOOK_MS = 1000
/** The sessions the window shows in the panes of its workbench (see App.tsx). */
let shownSessions = new Set<string>()

/** The sessions the window shows now: one of them waiting to be asked to go on is asked first. */
export function noteShownSessions(ids: readonly string[]): void {
  shownSessions = new Set(ids)
}

/**
 * Whether a session waiting to be asked to go on may be asked now, ready for it: the main process
 * says whose turn it is, for every window together (one at a time, a while apart, with room on the
 * computer, one a window shows first: see goOnTurns.ts). Asked again and again while it waits; true
 * once it has been given its turn, lately (GO_ON_GIVEN_MS); 'never' once it is not to be asked.
 */
export function goOnNow(sessionId: string): boolean | 'never' {
  if (goOnNever.delete(sessionId)) return 'never'
  const givenAt = goOnGiven.get(sessionId)
  goOnGiven.delete(sessionId)
  if (givenAt !== undefined && Date.now() - givenAt <= GO_ON_GIVEN_MS) return true
  if (goOnAsking.has(sessionId)) return false
  goOnAsking.add(sessionId)
  // Counted from the asking, given no sooner: an answer long on its way is given long ago.
  const askedAt = Date.now()
  void window.oyakata
    .goOnTurn(sessionId, shownSessions.has(sessionId), goOnSince.get(sessionId))
    .then((given) => {
      if (!given || !entries.has(sessionId)) return
      if (given === 'never') goOnNever.add(sessionId)
      else goOnGiven.set(sessionId, askedAt)
    }, () => {})
    .finally(() => goOnAsking.delete(sessionId))
  return false
}

/** A session gone: it is no longer waiting to be asked to go on. */
export function forgetGoOn(sessionId: string): void {
  goOnAsking.delete(sessionId)
  goOnGiven.delete(sessionId)
  goOnNever.delete(sessionId)
}

/** A start that ended before its agent read anything: the next one is asked to go on instead, for the same reason. */
export function interruptedStill(id: string, cause: GoOnCause): void {
  void interruptedAtStart?.then((cut) => cut.set(id, cause))
}

/**
 * Sessions cut off in the middle of a turn as the session host was restarted: each is asked once to
 * go on when it is resumed, as one cut off by the app going away is, told the session host was.
 */
export function noteInterrupted(ids: readonly string[]): void {
  if (!ids.length) return
  void interrupted().then((cut) => {
    for (const id of ids) cut.set(id, 'host')
  })
}

/** A session taken away is not continued from the last time the app went away, if it was working then. */
export function forgetInterrupted(id: string): void {
  // (The main process forgets it from its own list once the state no longer lists it.)
  void interrupted().then((cut) => cut.delete(id))
}
