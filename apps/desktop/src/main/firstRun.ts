// Whether the app is opened for the first time with this data folder, for the guide to a first
// session. Kept apart from the state (state.json): the guide being seen is not part of anyone's
// work, and a person who has used the app (a state is there) is never shown it.

import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The mark that the guide was seen (or put off), beside the state. */
const MARK = 'first-run.json'

let first: boolean | null = null
/** Whether a state file was there when the state was first read (one put aside as unreadable after that does not make it a first run). */
let hadState = false

/**
 * Taken once, when the state is first read: the first run when no state was ever written and
 * the guide was not seen. Later calls change nothing (the state is written by then).
 */
export function noteFirstRun(dataFolder: string, stateFile: string): void {
  if (first === null) {
    hadState = existsSync(stateFile)
    first = !hadState && !existsSync(join(dataFolder, MARK))
  }
}

/** Whether a state file was there when the app started, even if it was unreadable and put aside (taken now, if the state was not read yet). */
export function stateWasThere(stateFile: string, dataFolder: string): boolean {
  noteFirstRun(dataFolder, stateFile)
  return hadState
}

/** Whether to show the guide: the first run, until it was seen (taken now, if the state was not read yet). */
export function isFirstRun(dataFolder: string, stateFile: string): boolean {
  noteFirstRun(dataFolder, stateFile)
  return first === true
}

/** The guide seen or put off: not shown again with this data folder. */
export function firstRunSeen(dataFolder: string): void {
  first = false
  try {
    writeFileSync(join(dataFolder, MARK), JSON.stringify({ seenAt: Date.now() }))
  } catch {
    // Not writable: it is not shown again while the app runs, and may be once more next time.
  }
}
