// A scheduled task that starts a new session each time would leave one more agent running after every
// run, though nobody is at it. An hour after such a session came to rest, with nobody having it open
// and nothing left for it to do, it is put to sleep as a worktree's sessions are (see
// sleepHiddenWorktree): its process is stopped, its conversation kept, and opened it goes on.

import { continuesConversation, isHere, parseState, runsChatOnly, sessionsInLayout, type SessionStatus } from '@oyakata/core'
import { appState, sessionById } from './appState'
import { openWindows, send, statuses, terminalWindows } from './mainContext'
import { pullRequestWatches } from './pullRequestWatching'
import { archiveBlock } from './sessionArchive'
import { killSession, runsHere } from './sessionRuntime'
import { mailOnItsWay, wordToCome } from './sessionMail'
import { watchedSubagents } from './subagentsSeen'
import { phoneChats } from './viewers'

/** How long it rests first (shorter in the end-to-end check). */
const SLEEP_AFTER_MS = Number(process.env.OYAKATA_FINISHED_RUN_MS) || 60 * 60_000
/** When one that could not be put to sleep then (it was open, a message waited) is looked at again. */
const LOOK_AGAIN_MS = Math.min(SLEEP_AFTER_MS, 10 * 60_000)

const resting = new Map<string, ReturnType<typeof setTimeout>>()

/** Whether each Claude Code session's agent planned to go on by itself, as it said when its last turn ended. */
const planned = new Map<string, boolean>()

/** What the end of a turn said of that: undefined when it did not say (an earlier Claude Code, or a session host of an earlier version). */
export function runPlanned(sessionId: string, plans: boolean | undefined): void {
  if (plans === undefined) planned.delete(sessionId)
  else planned.set(sessionId, plans)
}

/** Whether a session's agent said it has planned to go on later by itself; undefined while it has not said. */
export const runPlans = (sessionId: string): boolean | undefined => planned.get(sessionId)

/** What a session's agent is at now: the hour begins as its turn ends, and is over with the next one. */
export function runStatus(sessionId: string, status: SessionStatus): void {
  if (status === 'waiting' && resting.has(sessionId)) return
  clearTimeout(resting.get(sessionId))
  resting.delete(sessionId)
  if (status === 'exited') planned.delete(sessionId)
  // Whether a task started it is looked at then: one that ends at once may do so before its row is saved.
  if (status === 'waiting') lookIn(sessionId, SLEEP_AFTER_MS)
}

function lookIn(sessionId: string, ms: number): void {
  const timer = setTimeout(() => {
    resting.delete(sessionId)
    // Gone, or stopped another way: it starts anew when it next comes to rest.
    if (!runsHere(sessionId) || statuses.get(sessionId)?.status !== 'waiting' || !sessionById(sessionId)?.scheduledTask) return
    if (!mayStop(sessionId)) return lookIn(sessionId, LOOK_AGAIN_MS)
    planned.delete(sessionId)
    killSession(sessionId)
    send('pty:worktree-slept', [sessionId])
  }, ms)
  timer.unref()
  resting.set(sessionId, timer)
}

function mayStop(id: string): boolean {
  const state = parseState(appState())
  const session = state?.sessions.find((s) => s.id === id)
  if (!state || !session || session.archived || !isHere(session.cwd)) return false
  // Its conversation would be lost with it, or it goes on by itself.
  if (!continuesConversation(session, state.sessions) || session.limitWait) return false
  // Word of another session, or of its pull request (Auto-fix), goes only to an agent that runs: so does
  // a message or a task's prompt held for it (waiting for its turn in the minute, or behind a draft).
  if (wordToCome(id) || mailOnItsWay(id) || pullRequestWatches()?.sessionIds().includes(id)) return false
  // What it planned ("look again in two hours") is kept in its process, and would not run. Not known, it may have.
  if (session.vendor === 'claude' && planned.get(id) !== false) return false
  // Its row says that it failed, or is at its limit: nothing else does.
  const end = statuses.get(id)?.end
  if (end && end !== 'stopped') return false
  // Open: in a workbench that is not asleep, a window of its own, or on a phone.
  if (state.workbenches.some((w) => !w.asleep && sessionsInLayout(w.layout).includes(id)) || terminalWindows.has(id)) return false
  if (openWindows().some((w) => w.chats.includes(id)) || [...phoneChats.values()].some((ids) => ids.includes(id))) return false
  // A terminal reports its idle state through the host. For a chat we need the stream
  // taken up first to know about background tasks and follow-ups.
  return !watchedSubagents.get(id)?.running.size && archiveBlock(id, runsChatOnly(session) ? 'archive' : 'sleep-terminal') === null
}
