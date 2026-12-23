// The real places of projects' folders, with links followed: a project opened through a link is one with
// the worktrees git makes of it. Asked for by a window's list, and kept for the notices sent from here.

import { parse } from 'node:path'
import { realPlace } from './drivePath.ts'

const known = new Map<string, string>()
/** The drives (or the one tree of folders elsewhere than on Windows) with a folder that has not answered yet. */
const waiting = new Set<string>()

/** A folder's real place if it was asked for before. */
export const knownPlace = (folder: string): string | undefined => known.get(folder)

/**
 * The real place of each folder; null where it cannot be told, and for the null of one that is not on this computer. One at a time, and none on a drive while
 * one there does not answer: each holds one of the few threads that all file work of the app shares.
 */
export async function realPlaces(folders: readonly (string | null)[], real: (folder: string) => Promise<string> = realPlace, limitMs = 3000): Promise<(string | null)[]> {
  const places: (string | null)[] = []
  for (const folder of folders) {
    const drive = parse(folder ?? '').root.toLowerCase()
    if (folder === null || waiting.has(drive)) {
      places.push(null)
      continue
    }
    waiting.add(drive)
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = real(folder).then((place) => { known.set(folder, place); return place }, () => null).finally(() => waiting.delete(drive))
    places.push(await Promise.race([answer, new Promise<null>((done) => { timer = setTimeout(done, limitMs, null) })]))
    clearTimeout(timer)
  }
  return places
}
