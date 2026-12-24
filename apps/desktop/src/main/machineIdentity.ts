// Which machine answers to a name: `ssh dev-box` may reach another one tomorrow (set up anew, or its
// address given to a new one). Each has a random word of its own beside what the app keeps there
// (see `env` in src/host/far.ts), and the last one seen for each name is kept here. When it is
// another, what the person said they trust there no longer holds (see index.ts).

import { readFileSync } from 'node:fs'
import { renameSyncInTime, writeWholeSync } from './fileInPlace'

let file = ''
let known = new Map<string, string>()
let onReplaced: (name: string) => void = () => {}
const replaced = new Map<string, number>()

/** Where the words are kept, and what is done when another machine answers to a name (see machineName), before anything is started there. */
export function startMachineIdentities(at: string, told: (name: string) => void): void {
  file = at
  onReplaced = told
  try {
    const raw: unknown = JSON.parse(readFileSync(at, 'utf8'))
    known = new Map(raw && typeof raw === 'object' ? Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string') : [])
  } catch {
    known = new Map()
  }
}

/**
 * Notes the word of the machine reached by `name`. One never seen before says nothing: it may be
 * the one the person trusted folders on in an earlier version. Null: it could not keep one, so one
 * that had a word is taken for another.
 */
export function noteMachineIdentity(name: string, word: string | null): void {
  const before = known.get(name)
  if (before === (word ?? undefined)) return
  if (before !== undefined) {
    replaced.set(name, timesReplaced(name) + 1)
    // First, so that a crash in between asks once too often rather than not at all.
    onReplaced(name)
  }
  if (word) known.set(name, word)
  else known.delete(name)
  try {
    writeWholeSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(known), null, 2))
    renameSyncInTime(`${file}.tmp`, file)
  } catch {
    // Kept in memory; written with the next change.
  }
}

/** How often another machine answered to `name` since the app started: a trust read before the last time was of the one before. */
export const timesReplaced = (name: string): number => replaced.get(name) ?? 0

/**
 * How often another machine had answered to its name (see timesReplaced) when each session on one
 * was started there by this app. One taken up instead (run on by the host there) has none.
 */
const startedWhenReplaced = new Map<string, number>()

/** The sessions last started there without the person being asked: when, and what startedWhenReplaced had of the run before. */
const startedUnasked = new Map<string, { at: number; before: number }>()

/**
 * A session started on a machine, `times` being timesReplaced of its name as it was started.
 * `asked`: only on the person's word, which another machine by that name does not have.
 */
export function noteStartedThere(sessionId: string, times: number, asked = true): void {
  if (asked) startedUnasked.delete(sessionId)
  else startedUnasked.set(sessionId, { at: Date.now(), before: startedWhenReplaced.get(sessionId) ?? 0 })
  startedWhenReplaced.set(sessionId, times)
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
  return at !== undefined ? at === timesReplaced(machine) : timesReplaced(machine) === 0
}
