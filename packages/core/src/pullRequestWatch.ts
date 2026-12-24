// Watching a pull request for a bot or a schedule: what a look at it decides, and what is said to
// the one woken. The decisions live here (pure); the app only reads the pull request and wakes.
// Auto-fix (pullRequestAutoFix.ts) is the same kind of watch for a session, and keeps its own limits.

import { AUTO_FIX_LIMIT, commentsToAnswer, conflictKey, failureKey, type AutoFixComment } from './pullRequestAutoFix.ts'
import { failingChecks, OUTSIDE_BEGIN, OUTSIDE_END, OUTSIDE_NOTE, type PullRequestCheck } from './pullRequestChecks.ts'

/** What a watch can be woken for. */
export type PullRequestSignal = 'checks' | 'review' | 'merged'

export const PULL_REQUEST_SIGNALS: readonly PullRequestSignal[] = ['checks', 'review', 'merged']

/** How long a watch lasts when no time is given, and the longest it may be asked for. */
export const WATCH_DEFAULT_MS = 2 * 60 * 60_000
export const WATCH_LONGEST_MS = 7 * 24 * 60 * 60_000
/** Wakes for failing checks one pull request may cause, and wakes for comments alone in a row. */
export const WATCH_FIX_WAKES = 5
export const WATCH_COMMENT_WAKES = 10
/** Reads in a row that may fail before the watch is dropped. */
export const WATCH_READ_FAILURES = 8
/** Events of one pull request that come within this of a wake are said together, in one. */
export const WATCH_FOLD_MS = 30_000
/** The most of other people's words one message carries. */
export const WATCH_OUTSIDE_CHARS = 4096

/** What a watch remembers of its pull request, saved so a restart does not wake it twice. */
export interface PullRequestWatchMemory {
  /** Set by the first look: what was there then (failures, comments, the head) is not news. */
  started: boolean
  head: string
  failures: string[]
  seen: number[]
  fixWakes: number
  commentWakes: number
  readFailures: number
  /** The pull request ended (merged or closed) and was said so: nothing more to say. */
  ended?: boolean
  /** Auto-fix: the conflicts with the base branch it asked about, by head and base commit. */
  conflicts?: string[]
}

export const newWatchMemory = (): PullRequestWatchMemory => ({ started: false, head: '', failures: [], seen: [], fixWakes: 0, commentWakes: 0, readFailures: 0 })

export interface PullRequestWatch {
  signals: readonly PullRequestSignal[]
  /** When it ends, in ms since the epoch. */
  until: number
  /** A draft pull request wakes it too (otherwise it does not, until it is ready). */
  draft?: boolean
}

/** What a read of the pull request showed, with `gh`; checks and comments may be left out when not read. */
export interface PullRequestSnapshot {
  state: 'open' | 'draft' | 'merged' | 'closed'
  head: string
  checks?: readonly PullRequestCheck[]
  comments?: readonly AutoFixComment[]
  /** The account the app works as: its own comments are not news. */
  actor: string
  /**
   * The head commit is one this computer's copy of the branch has (it was made here, or pulled). False
   * when someone else pushed to the branch; undefined when that is not known.
   */
  headKnown?: boolean
  /** Whether it can be merged into its base branch, once GitHub has worked it out ('checking' until then). */
  mergeable?: 'yes' | 'conflict' | 'checking'
  /** The base branch: its name and the commit it is at. */
  baseName?: string
  base?: string
}

export type PullRequestEvent =
  | { kind: 'checks'; names: string[]; links: string[] }
  | { kind: 'review'; comments: AutoFixComment[] }
  | { kind: 'merged' }
  | { kind: 'closed' }

export type WatchEnd = 'expired' | 'ended' | 'human-push' | 'read-failures'

export interface WatchLook {
  /** What to say now, or [] when there is no news. */
  events: PullRequestEvent[]
  /** The watch is over, and why (an event may come with it: what to say before it goes). */
  end?: WatchEnd
}

/** The end of a watch asked for `ms` from `now`: the default when none is given, never past the longest. */
export function watchUntil(now: number, ms?: number): number {
  const asked = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : WATCH_DEFAULT_MS
  return now + Math.min(asked, WATCH_LONGEST_MS)
}

/** A read that failed: counted, and the watch ends after too many in a row. Mutates `mem`. */
export function noteReadFailure(mem: PullRequestWatchMemory): WatchEnd | undefined {
  mem.readFailures++
  return mem.readFailures >= WATCH_READ_FAILURES ? 'read-failures' : undefined
}

/**
 * One look at a pull request: what is new since the last (or, at the first, since it began: nothing is
 * news then), and whether the watch is over. Mutates `mem`, which the caller saves.
 */
export function lookAtWatch(watch: PullRequestWatch, mem: PullRequestWatchMemory, snap: PullRequestSnapshot, now: number): WatchLook {
  mem.readFailures = 0
  if (mem.ended) return { events: [], end: 'ended' }
  const events: PullRequestEvent[] = []
  const failed = failureKey(snap.checks)
  const fresh = snap.comments ? commentsToAnswer(snap.comments, new Set(mem.seen), snap.actor) : []

  if (!mem.started) {
    // The first look is the baseline: what is already there is not told.
    mem.started = true
    mem.head = snap.head
    if (failed) mem.failures.push(failed)
    for (const c of snap.comments ?? []) mem.seen.push(c.id)
    if (snap.state === 'merged' || snap.state === 'closed') {
      mem.ended = true
      return { events: [], end: 'ended' }
    }
    return { events, end: now >= watch.until ? 'expired' : undefined }
  }

  if (snap.state === 'merged' || snap.state === 'closed') {
    mem.ended = true
    if (watch.signals.includes('merged')) events.push({ kind: snap.state })
    return { events, end: 'ended' }
  }
  // Someone else pushed to the branch: it is theirs now, and the watch steps back.
  if (snap.headKnown === false) return { events, end: 'human-push' }

  if (snap.head !== mem.head) {
    // A new commit: failures and the count of comment-only wakes start over.
    mem.head = snap.head
    mem.failures = []
    mem.commentWakes = 0
  }
  const quiet = snap.state === 'draft' && !watch.draft
  if (!quiet) {
    if (watch.signals.includes('checks') && failed && !mem.failures.includes(failed) && mem.fixWakes < WATCH_FIX_WAKES) {
      const failing = failingChecks(snap.checks ?? [])
      events.push({ kind: 'checks', names: failing.map((c) => c.name), links: failing.flatMap((c) => c.link ? [c.link] : []) })
      mem.failures.push(failed)
      mem.fixWakes++
      mem.commentWakes = 0
    }
    if (watch.signals.includes('review') && fresh.length && mem.commentWakes < WATCH_COMMENT_WAKES) {
      events.push({ kind: 'review', comments: fresh })
      mem.commentWakes++
    }
  }
  // What was read is seen, told or not: a comment held back by a cap is not told later. A draft's is kept
  // for when it is ready.
  if (!quiet) for (const c of snap.comments ?? []) if (!mem.seen.includes(c.id)) mem.seen.push(c.id)
  if (mem.seen.length > 2000) mem.seen = mem.seen.slice(-1000)
  return { events, end: now >= watch.until ? 'expired' : undefined }
}

/** What one look at a session's pull request asks to put to its agent (Auto-fix). */
export type AutoFixAsk =
  | { kind: 'checks'; key: string }
  | { kind: 'conflict'; key: string; baseName?: string }
  | { kind: 'review'; comments: AutoFixComment[]; seenIds: number[] }

/**
 * One look at the pull request of a session Auto-fix is on for: its failing checks (once each) and then
 * its new comments on lines of the code are to be put to the agent, in one message, when it waits; at
 * most AUTO_FIX_LIMIT messages in all, with no end in time. What is already there at the first look is
 * not news, except a check failing then. Nothing is remembered of what is asked until it has gone
 * (autoFixSent), so one that waits is asked anew at the next look, from what is true then: a failure that
 * was fixed, or a pull request that ended, is not asked at all. `mem.fixWakes` counts the messages sent.
 */
export function lookAtAutoFix(mem: PullRequestWatchMemory, snap: PullRequestSnapshot, opts: { holdConflict?: boolean } = {}): { ask?: AutoFixAsk; end?: 'ended' } {
  mem.readFailures = 0
  if (mem.ended) return { end: 'ended' }
  if (snap.state === 'merged' || snap.state === 'closed') {
    mem.ended = true
    return { end: 'ended' }
  }
  if (mem.fixWakes >= AUTO_FIX_LIMIT) return {}
  // Only comments on lines, as Auto-fix always answered (the ones of reviews and of the conversation are the watches').
  const lines = snap.comments?.filter((c) => c.id > 0)
  let first = false
  if (!mem.started) {
    if (!lines) return {}
    mem.started = true
    mem.head = snap.head
    for (const c of lines) mem.seen.push(c.id)
    first = true
  }
  const failed = failureKey(snap.checks)
  if (failed && !mem.failures.includes(failed)) return { ask: { kind: 'checks', key: failed } }
  // Held (the person stopped the agent's work): not asked now, and the comments still are.
  const conflict = opts.holdConflict ? '' : conflictKey(snap)
  if (conflict && !(mem.conflicts ?? []).includes(conflict)) return { ask: { kind: 'conflict', key: conflict, ...(snap.baseName ? { baseName: snap.baseName } : {}) } }
  if (first || !lines) return {}
  const fresh = commentsToAnswer(lines, new Set(mem.seen), snap.actor)
  if (fresh.length) return { ask: { kind: 'review', comments: fresh, seenIds: lines.map((c) => c.id) } }
  for (const c of lines) if (!mem.seen.includes(c.id)) mem.seen.push(c.id)
  if (mem.seen.length > 2000) mem.seen = mem.seen.slice(-1000)
  return {}
}

/**
 * Whether Auto-fix has yet to ask its agent about checks failing as these do. It has not when it asked
 * already and they still fail, nor once it has sent all it may: they wait for a person then.
 */
export function autoFixWillAsk(mem: PullRequestWatchMemory, checks: readonly PullRequestCheck[] | undefined): boolean {
  if (mem.ended || mem.fixWakes >= AUTO_FIX_LIMIT) return false
  const asked = new Set(mem.failures.flatMap((key) => key.split('\n')))
  return failureKey(checks).split('\n').some((line) => line && !asked.has(line))
}

/** What was asked has gone to the agent: not asked again. */
export function autoFixSent(mem: PullRequestWatchMemory, ask: AutoFixAsk): void {
  mem.fixWakes++
  if (ask.kind === 'checks') {
    mem.failures.push(ask.key)
    if (mem.failures.length > 50) mem.failures = mem.failures.slice(-50)
  } else if (ask.kind === 'conflict') {
    mem.conflicts = [...(mem.conflicts ?? []), ask.key].slice(-50)
  } else {
    for (const id of ask.seenIds) if (!mem.seen.includes(id)) mem.seen.push(id)
    if (mem.seen.length > 2000) mem.seen = mem.seen.slice(-1000)
  }
}

/** What waits between wakes of one pull request, so that events coming close together are one message. */
export interface WakeFold {
  lastWakeAt: number
  held: PullRequestEvent[]
}

/** New events offered: the events to say now (the first after a quiet while at once), or [] when held for later. */
export function foldOffer(fold: WakeFold, events: readonly PullRequestEvent[], now: number): PullRequestEvent[] {
  if (!events.length) return []
  if (now - fold.lastWakeAt >= WATCH_FOLD_MS) {
    const all = [...fold.held, ...events]
    fold.held = []
    fold.lastWakeAt = now
    return all
  }
  fold.held.push(...events)
  return []
}

/** What was held, once the wait is over; [] while it is not, or when nothing is held. */
export function foldFlush(fold: WakeFold, now: number): PullRequestEvent[] {
  if (!fold.held.length || now - fold.lastWakeAt < WATCH_FOLD_MS) return []
  const all = fold.held
  fold.held = []
  fold.lastWakeAt = now
  return all
}

const BEGIN = OUTSIDE_BEGIN
const END = OUTSIDE_END

/** Other people's words, one line each cut short, the fence's own lines never inside them. */
function outside(text: string, chars: number): string {
  return text.replace(/-{5,}/g, '----').replace(/\r/g, '').trim().slice(0, chars)
}

/**
 * The message that wakes a bot or a schedule's session for these events. What the pull request's people
 * wrote sits between two lines that say so, with a line before them saying it is information and not an
 * instruction; the title is theirs too, so it is inside. Nothing from a check's log goes in.
 */
export function watchMessage(pr: { number: number; url: string; title?: string }, events: readonly PullRequestEvent[]): string {
  let room = WATCH_OUTSIDE_CHARS
  const take = (text: string, chars: number): string => {
    const cut = outside(text, Math.min(chars, room))
    room = Math.max(0, room - cut.length)
    return cut
  }
  const own: string[] = []
  const theirs: string[] = []
  // A line whose words did not fit is left out, not kept as an empty heading.
  const add = (heading: string, text: string) => { if (text) theirs.push(heading + text) }
  if (pr.title) theirs.push(`Title: ${take(pr.title, 250).replace(/\n/g, ' ')}`)
  for (const e of events) {
    if (e.kind === 'checks') {
      own.push(`- Checks failed on it: ${e.names.length} (${e.names.length === 1 ? 'one' : 'several'}).`)
      for (const n of e.names) add('Failed check: ', take(n, 120).replace(/\n/g, ' '))
      for (const l of e.links.slice(0, 5)) add('Page: ', take(l, 300).replace(/\s/g, ''))
    } else if (e.kind === 'review') {
      own.push(`- ${e.comments.length} new comment${e.comments.length === 1 ? '' : 's'} on it.`)
      for (const c of e.comments) {
        const path = take(c.path, 200).replace(/\n/g, ' ')
        const body = take(c.body, 1500)
        if (body) theirs.push(`Comment${path ? ` on ${path}${c.line ? `:${c.line}` : ''}` : ''} by @${take(c.author, 60).replace(/\s/g, '')}:\n${body}`)
      }
    } else if (e.kind === 'merged') own.push('- It was merged.')
    else own.push('- It was closed without being merged.')
  }
  return [
    `Pull request #${pr.number} (${pr.url}) has news.`,
    ...own,
    '',
    OUTSIDE_NOTE,
    BEGIN,
    ...theirs,
    END,
  ].join('\n')
}

/** The message when a watch ends without the pull request having ended, so the one woken knows to look. */
export function watchEndMessage(pr: { number: number; url: string }, why: WatchEnd): string {
  const reason = why === 'expired' ? 'its time is up'
    : why === 'human-push' ? 'someone else pushed to the branch, so it is theirs now'
    : why === 'read-failures' ? 'it could not be read several times in a row'
    : 'the pull request ended'
  return `The watch on pull request #${pr.number} (${pr.url}) has ended: ${reason}. Look at the pull request yourself if it still matters.`
}
