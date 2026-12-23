// The answers about folders' real places (see tellPlaces in main/realPlaces.ts), as what is about to be
// deleted is held against them.

import type { PlaceToldOf } from '@oyakata/core'
import type { PlaceTold } from './api'

/** Null for a folder whose disk did not answer, and for one that was not asked about. */
export function placesTold(folders: readonly string[], found: readonly PlaceTold[]): PlaceToldOf {
  const by = new Map(folders.map((folder, i) => [folder, found[i]]))
  return (folder) => {
    const told = by.get(folder)
    if (!told) return null
    return 'place' in told ? told.place : told.why === 'unanswered' ? null : undefined
  }
}
