import { continuesAfterRestart } from '@oyakata/core'
import { entries, settingsSource } from './terminalState'
import type { GoOnCause } from './terminalTypes'

// Sessions whose agent was in the middle of a turn when the app went away (quit, update,
// crash), or when the session host was restarted from the app: each is asked once to continue when
// it is resumed, told what was restarted. One that waited for work it had left in the background is
// told once that this stopped: it would wait for ever. The main process keeps the list of the first from the
// statuses, and keeps the computer awake while agents work.
let interruptedAtStart: Promise<Map<string, GoOnCause>> | null = null
const causeOf = ({ background, host }: { background: boolean; host?: true }): GoOnCause => `${host ? 'host' : 'app'}${background ? '-background' : ''}`
const interrupted = () =>
  (interruptedAtStart ??= window.oyakata.workingAtStart().then(
    (cut) => new Map(cut.map((one) => [one.sessionId, causeOf(one)])),
    () => new Map<string, GoOnCause>(),
  ))
/** Those to be asked whatever the main process has of them (see interruptedStill). */
const stillCut = new Set<string>()
/**
 * What cut a session's turn short when it last stopped, if anything did and it is to be asked to go on
 * still. The main process has them for every window: one is off its list once the prompt is
 * submitted, or gets to work before that (given a message, or in another window). One that ends while it
 * waits for its turn, with its session host or by itself, is asked once it is started again.
 */
export async function wasInterrupted(sessionId: string): Promise<GoOnCause | null> {
  const cut = await interrupted()
  let cause = cut.get(sessionId) ?? null
  cut.delete(sessionId)
  if (!stillCut.delete(sessionId)) {
    const now = await window.oyakata.workingAtStart().catch(() => null)
    const one = now?.find((o) => o.sessionId === sessionId)
    if (now) cause = one ? causeOf(one) : null
  }
  console.log('GOON was ' + sessionId + ' cause=' + cause + ' atStart=' + cut.size)
  return cause && asksToGoOn(sessionId) ? cause : null
}

/** Whether a session cut off is to be asked to go on; turned off in the settings, the main process is told that this one came back, and marks it unread. */
export function asksToGoOn(sessionId: string): boolean {
  if (continuesAfterRestart(settingsSource())) return true
  void window.oyakata.goOnTurn(sessionId, false, undefined, true).catch(() => {})
  return false
}

/** Sessions whose turn to be asked to go on is asked about now, each with the mark of that asking, and those given it, and when, to be asked when next ready. */
const goOnAsking = new Map<string, symbol>()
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
 * `turnedOff`, for one a restart cut off: called when the person has turned that off in the settings
 * meanwhile, and it is not to ask again.
 */
export function goOnNow(sessionId: string, turnedOff?: () => void): boolean | 'never' {
  if (goOnNever.delete(sessionId)) return 'never'
  const givenAt = goOnGiven.get(sessionId)
  goOnGiven.delete(sessionId)
  if (givenAt !== undefined && Date.now() - givenAt <= GO_ON_GIVEN_MS) return true
  if (goOnAsking.has(sessionId)) return false
  const asking = Symbol()
  goOnAsking.set(sessionId, asking)
  // Counted from the asking, given no sooner: an answer long on its way is given long ago.
  const askedAt = Date.now()
  void window.oyakata
    .goOnTurn(sessionId, shownSessions.has(sessionId), goOnSince.get(sessionId), !!turnedOff)
    .then((given) => {
      // Asked for a wait that is over: another has begun (see beginGoOn), and asks for itself.
      if (goOnAsking.get(sessionId) !== asking) return
      if (given === null) return turnedOff?.()
      if (!given || !entries.has(sessionId)) return
      if (given === 'never') goOnNever.add(sessionId)
      else goOnGiven.set(sessionId, askedAt)
    }, () => {})
    .finally(() => {
      if (goOnAsking.get(sessionId) === asking) goOnAsking.delete(sessionId)
    })
  return false
}

/** A session begins to wait to be asked to go on. That a wait before was for nothing says nothing of this one, nor does an answer still on its way to that. */
export function beginGoOn(sessionId: string, since: number): void {
  goOnAsking.delete(sessionId)
  goOnNever.delete(sessionId)
  goOnSince.set(sessionId, since)
}

/** A session gone: it is no longer waiting to be asked to go on. */
export function forgetGoOn(sessionId: string): void {
  goOnAsking.delete(sessionId)
  goOnGiven.delete(sessionId)
  goOnNever.delete(sessionId)
}

/** A start that ended before its agent read anything: the next one is asked to go on instead, for the same reason. */
export function interruptedStill(id: string, cause: GoOnCause): void {
  stillCut.add(id)
  void interruptedAtStart?.then((cut) => cut.set(id, cause))
}

/**
 * Sessions cut off in the middle of a turn as the session host was restarted: each is asked once to
 * go on when it is resumed, as one cut off by the app going away is, told the session host was.
 * `background`: those that waited for work they had left in the background.
 */
export function noteInterrupted(ids: readonly string[], background: readonly string[]): void {
  if (!ids.length && !background.length) return
  void interrupted().then((cut) => {
    for (const id of ids) cut.set(id, 'host')
    for (const id of background) cut.set(id, 'host-background')
  })
}

/** A session taken away is not continued from the last time the app went away, if it was working then. */
export function forgetInterrupted(id: string): void {
  // (The main process forgets it from its own list once the state no longer lists it.)
  void interrupted().then((cut) => cut.delete(id))
}
