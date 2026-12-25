// The branch each ordinary folder of a repository has checked out now, for the pull request of a session
// there: a session in a worktree of its own keeps its branch itself.

import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import type { FolderBranch } from '../shared/api'
import { git } from './gitRun'
import { isLocalPath } from './pathChecks'
import { repositoryRoot } from './worktrees'

/** How long the repository of a folder and its default branch are taken as they were read; the branch is read every time. */
const PLACE_KEPT_MS = 5 * 60_000
/** How many folders are looked at in one go. */
export const FOLDERS_MOST = 200
/** How many are asked about at a time where none is left out: programs are started for each the first time. */
const ASKED_AT_ONCE = 20

interface Place { root: string; gitDir: string; main: string }
const places = new Map<string, { at: number; place: Promise<Place | null> }>()

async function placeOf(folder: string): Promise<Place | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  const [dir, main] = await Promise.all([
    git(folder, ['rev-parse', '--absolute-git-dir'], 5_000, undefined, { optional: true }),
    git(folder, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 5_000, undefined, { optional: true }),
  ])
  if (!dir.ok) return null
  return { root, gitDir: normalize(dir.out.trim()), main: main.ok ? main.out.trim().replace(/^origin\//, '') : '' }
}

function keptPlace(folder: string): Promise<Place | null> {
  let kept = places.get(folder)
  if (!kept || Date.now() - kept.at >= PLACE_KEPT_MS) places.set(folder, kept = { at: Date.now(), place: placeOf(folder).catch(() => null) })
  return kept.place
}

async function branchOf(folder: string): Promise<FolderBranch | null> {
  const place = await keptPlace(folder)
  if (!place) return null
  // Read from git's own file: asked every few seconds, so no program is started for it.
  const head = await readFile(join(place.gitDir, 'HEAD'), 'utf8').catch(() => null)
  if (head === null) {
    places.delete(folder)
    return null
  }
  let branch = /^ref: refs\/heads\/(.+?)\s*$/.exec(head)?.[1] ?? ''
  if (branch === '.invalid') {
    // How a repository that keeps its refs in tables says that they are not in this file.
    const asked = await git(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 5_000, undefined, { optional: true })
    branch = asked.ok ? asked.out.trim() : ''
  }
  // Pull requests are found by the name of their branch, and that of the default branch is also what
  // many forks send theirs from: a stranger's would be taken for one of this folder.
  if (!branch || (place.main ? branch === place.main : branch === 'main' || branch === 'master')) return null
  return { root: place.root, branch }
}

const foldersHere = (folders: unknown): string[] => [...new Set((Array.isArray(folders) ? folders : []).filter(isLocalPath))]

/**
 * The repository of each of these folders on this computer, however many, whatever is checked out; none for
 * one outside git. `again`: one that was outside git is looked at anew, as it may have been made a repository.
 */
export async function folderRepositories(folders: unknown, again = false): Promise<Record<string, string>> {
  const all = foldersHere(folders)
  const rootOf = async (folder: string) => {
    if (again && !(await keptPlace(folder))) places.delete(folder)
    return [folder, (await keptPlace(folder))?.root] as const
  }
  const read: (readonly [string, string | undefined])[] = []
  for (let i = 0; i < all.length; i += ASKED_AT_ONCE) read.push(...await Promise.all(all.slice(i, i + ASKED_AT_ONCE).map(rootOf)))
  return Object.fromEntries(read.flatMap(([folder, root]) => (root ? [[folder, root]] : [])))
}

/** For each of these folders on this computer, its repository and the branch checked out now; none for one outside git, with no branch checked out, or on the default branch. */
export async function folderBranches(folders: unknown): Promise<Record<string, FolderBranch>> {
  const read = await Promise.all(foldersHere(folders).slice(0, FOLDERS_MOST).map(async (folder) => [folder, await branchOf(folder)] as const))
  return Object.fromEntries(read.flatMap(([folder, found]) => (found ? [[folder, found]] : [])))
}
