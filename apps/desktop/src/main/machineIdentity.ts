// Which machine answers to a name: `ssh dev-box` may reach another one tomorrow (set up anew, or its
// address given to a new one). Each has a random word of its own beside what the app keeps there
// (see `env` in src/host/far.ts), and the last one seen for each name is kept here. When it is
// another, what the person said they trust there no longer holds (see index.ts).

import { readAsSaved, readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'

let file = ''
let known = new Map<string, string>()
let onReplaced: (name: string) => unknown = () => {}
/** Names whose last word stays in the file, as what was trusted there could not be taken back in it: the next start does it again. */
let owed = new Map<string, string | undefined>()
/**
 * Once the file could not be read as it was saved, a name without a word may be one that had one: it is
 * taken for another machine, once. These are the names that were since; null while the file is whole.
 */
let settled: Set<string> | null = null
const SETTLED = 'settledSince'
const replaced = new Map<string, number>()
/**
 * By name, the sessions last on a machine that had it before the one that has it now: kept too, as one
 * may be opened only after the app has been started again. Under a key no name of a machine is.
 */
let before = new Map<string, string[]>()
const BEFORE = 'sessionsBefore'
/** The sessions of the one before that started anew on the one that took its name without the person being asked: kept too. */
let anew = new Set<string>()
const ANEW = 'sessionsStartedAnew'
let sessionsOn: (name: string) => readonly string[] = () => []

/**
 * Where the words are kept, and what is done when another machine answers to a name (see machineName),
 * before anything is started there. `on`: the sessions on a machine by then, but those running there already.
 * `told` answers false when not all of it could be written: it is told again at the next start.
 */
export function startMachineIdentities(at: string, told: (name: string) => unknown, on: (name: string) => readonly string[] = () => []): void {
  file = at
  onReplaced = told
  sessionsOn = on
  for (const counts of [replaced, startedWhenReplaced, startedUnasked]) counts.clear()
  owed = new Map()
  settled = null
  try {
    const raw = readJsonKeepingUnreadable(at, (data) => (data && typeof data === 'object' && !Array.isArray(data) ? 'usable' : 'unusable')) as Record<string, unknown> | null
    known = new Map(Object.entries(raw ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
    const lists = raw?.[BEFORE]
    const since = raw?.[SETTLED]
    if (Array.isArray(since)) settled = new Set(since.filter((name) => typeof name === 'string'))
    before = new Map(lists && typeof lists === 'object' ? Object.entries(lists).flatMap(([name, ids]) => (Array.isArray(ids) ? [[name, ids.filter((id) => typeof id === 'string')]] : [])) : [])
    const ids = raw?.[ANEW]
    anew = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [])
  } catch {
    known = new Map()
    before = new Map()
    anew = new Set()
    settled = new Set()
  }
  if (readAsSaved(at)) return
  settled ??= new Set()
  // At once: a start before the next change must know it too.
  keep()
}

function keep(): void {
  try {
    const words = Object.fromEntries([...known, ...owed].filter(([, word]) => word !== undefined))
    const since = settled && [...settled].filter((name) => !owed.has(name))
    writeFileInPlaceSync(file, JSON.stringify({ ...words, ...(before.size ? { [BEFORE]: Object.fromEntries(before) } : {}), ...(anew.size ? { [ANEW]: [...anew] } : {}), ...(since ? { [SETTLED]: since } : {}) }, null, 2))
  } catch {
    // Kept in memory; written with the next change, or not in this run where the file could not be read.
  }
}

/**
 * Notes the word of the machine reached by `name`. One never seen before says nothing: it may be
 * the one the person trusted folders on in an earlier version; unless what was seen is not known (see `settled`). Null: it could not keep one, so one
 * that had a word is taken for another.
 */
export function noteMachineIdentity(name: string, word: string | null): void {
  const last = known.get(name)
  const unsure = last === undefined && !!settled && !settled.has(name)
  if (last === (word ?? undefined) && !unsure) return
  if (last !== undefined || unsure) {
    before.set(name, [...sessionsOn(name)])
    replaced.set(name, timesReplaced(name) + 1)
    // First, so that a crash in between asks once too often rather than not at all.
    if (onReplaced(name) !== false) owed.delete(name)
    else if (!owed.has(name)) owed.set(name, last)
    settled?.add(name)
  }
  if (word) known.set(name, word)
  else known.delete(name)
  keep()
}

/** The word of the machine last known by `name`; null when it has none. */
export const machineWord = (name: string): string | null => known.get(name) ?? null

const wasBefore = (sessionId: string): boolean => [...before.values()].some((ids) => ids.includes(sessionId))

/** How often another machine answered to `name` since the app started: a trust read before the last time was of the one before. */
export const timesReplaced = (name: string): number => replaced.get(name) ?? 0

/**
 * How often another machine had answered to its name (see timesReplaced) when each session on one
 * was started there since the app started. One taken up instead (run on by the host there) has none.
 */
const startedWhenReplaced = new Map<string, number>()

/** The sessions last started there without the person being asked: when, and what startedWhenReplaced had of the run before. */
const startedUnasked = new Map<string, { at: number; before: number }>()

/**
 * A session started on a machine, `times` being timesReplaced of its name as it was started.
 * `asked`: only on the person's word, which another machine by that name does not have.
 */
export function noteStartedThere(sessionId: string, times: number, asked = true): void {
  const ofAnother = wasBefore(sessionId) || (startedWhenReplaced.get(sessionId) ?? times) !== times
  if (asked ? anew.delete(sessionId) : ofAnother && !anew.has(sessionId) && anew.add(sessionId)) keep()
  if (asked) startedUnasked.delete(sessionId)
  else startedUnasked.set(sessionId, { at: Date.now(), before: startedWhenReplaced.get(sessionId) ?? (wasBefore(sessionId) ? -1 : 0) })
  startedWhenReplaced.set(sessionId, times)
  noteTakenUpThere(sessionId)
}

/** A session goes on on the machine that has its name now, taken up or started: the one before is no longer its own. */
export function noteTakenUpThere(sessionId: string): void {
  if (!wasBefore(sessionId)) return
  for (const [name, ids] of before) {
    const rest = ids.filter((id) => id !== sessionId)
    if (rest.length) before.set(name, rest)
    else before.delete(name)
  }
  keep()
}

/**
 * Which machine what has waited since `since` for a session on `machine` was meant for: the one it was
 * started on now, or another that had the name then. 'unknown' till it has said who it is (`known`).
 */
export function meantFor(sessionId: string, machine: string, since: number, known: boolean): 'this' | 'another' | 'unknown' {
  const started = startedUnasked.get(sessionId)
  if (!started || since > started.at) return 'this'
  if (!known) return 'unknown'
  return started.before === timesReplaced(machine) ? 'this' : 'another'
}

/**
 * Whether the machine that answers to `machine`'s name now is the one a session there was started
 * on: one started since another machine last answered to it, or, taken up, while none other has.
 * A host on a machine that took the name could say it runs the sessions of the one before.
 */
export function farSessionCurrent(sessionId: string, machine: string): boolean {
  const at = startedWhenReplaced.get(sessionId)
  return at !== undefined ? at === timesReplaced(machine) : timesReplaced(machine) === 0 && !wasBefore(sessionId)
}

/**
 * Whether a session on `machine` shows that the person works on the one that answers to the name now: one
 * that started anew there by itself, when it was the one before's, does not.
 */
export const workedOnNow = (session: { id: string }, machine: string): boolean => farSessionCurrent(session.id, machine) && !anew.has(session.id)
