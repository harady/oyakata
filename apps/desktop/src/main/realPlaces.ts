// The real places of projects' folders, with links followed: a project opened through a link is one with
// the worktrees git makes of it. Asked for by a window's list, and kept for the notices sent from here.

import { parse } from 'node:path'
import { realPlace } from './drivePath.ts'

const known = new Map<string, string>()
/** What is being asked for now: two windows that open together share one answer. */
const asking = new Map<string, Promise<string | null>>()
/** The drives (or the one tree of folders elsewhere than on Windows) with a folder that did not answer in time, until it does. */
const stuck = new Set<string>()

/** A folder's real place if it was asked for before. */
export const knownPlace = (folder: string): string | undefined => known.get(folder)

const askedFor = new Set<string>()

/** Asks, once each, for the places not asked for yet (for a list that is made here, without a window); `onKnown` when one was told. */
export function askPlaces(folders: Iterable<string>, onKnown: () => void, real?: (folder: string) => Promise<string>): void {
  const unasked = [...new Set(folders)].filter((folder) => !askedFor.has(folder))
  if (!unasked.length) return
  for (const folder of unasked) askedFor.add(folder)
  void realPlaces(unasked, real).then((places) => { if (places.some((place) => place !== null)) onKnown() })
}

/**
 * The real place of each folder; null where it cannot be told (given as null: a folder on another machine).
 * One at a time, and none on a drive while one there is past its time: each holds one of the few threads
 * that all file work of the app shares.
 */
export async function realPlaces(folders: readonly (string | null)[], real: (folder: string) => Promise<string> = realPlace, limitMs = 3000): Promise<(string | null)[]> {
  const places: (string | null)[] = []
  for (const folder of folders) {
    const drive = parse(folder ?? '').root.toLowerCase()
    if (folder === null || stuck.has(drive)) {
      places.push(null)
      continue
    }
    const answer = asking.get(folder) ?? real(folder).then((place) => { known.set(folder, place); return place }, () => null)
      .finally(() => { asking.delete(folder); stuck.delete(drive) })
    asking.set(folder, answer)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((done) => { timer = setTimeout(() => { stuck.add(drive); done(null) }, limitMs) })
    places.push(await Promise.race([answer, late]))
    clearTimeout(timer)
  }
  return places
}
