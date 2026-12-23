// `oyakata debug profile` keeps each result in a folder of its own in the logs folder. Without a limit
// they pile up over months of use; the latest few stay.

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { removeFolderSync } from './removeFolder.ts'

/** How many results are kept. */
export const PROFILES_KEPT = 5

/** Removes all but the newest `kept` folders named `profile-<date>-<time>` (the names sort by time). */
export function pruneProfileFolders(logs: string, kept = PROFILES_KEPT): void {
  let names: string[]
  try {
    names = readdirSync(logs).filter((name) => /^profile-\d{8}-\d{6}$/.test(name)).sort()
  } catch {
    return
  }
  for (const name of names.slice(0, Math.max(0, names.length - kept))) {
    try {
      removeFolderSync(join(logs, name), 1)
    } catch {
      // In use; the next profile tries again.
    }
  }
}
