// The repositories in a folder that is in none itself, such as a folder that holds a website and its
// server side by side: what changed there is each one's own, so the side panel shows them one by one.

import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { noteRepositoriesInside } from './changes'
import { isLocalPath } from './pathChecks'
import { git } from './worktrees'

/** With more than these, a folder is a place that holds projects (a home folder), not one project. */
export const REPOSITORIES_INSIDE_MAX = 20
/** Folders looked at in one folder at most, and one further down in all. */
const LOOKED_AT_MAX = 200
const FURTHER_DOWN_MAX = 1000

/** The folders in a folder that could be, or hold, a repository of its project. A link is not followed. */
async function foldersIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, LOOKED_AT_MAX)
    .map((name) => join(folder, name))
}

const isRepository = (folder: string) => access(join(folder, '.git')).then(() => true, () => false)

/** The repositories directly in a folder, and in the folders there that are none; none for a folder in a repository, or with too many. */
export async function findRepositoriesInside(folder: string): Promise<string[]> {
  if ((await git(folder, ['rev-parse', '--git-dir'], 5_000, undefined, { optional: true })).ok) return []
  const found: string[] = []
  let left = FURTHER_DOWN_MAX
  for (const child of await foldersIn(folder)) {
    if (await isRepository(child)) found.push(child)
    else {
      const further = left > 0 ? (await foldersIn(child)).slice(0, left) : []
      left -= further.length
      for (const inner of further) if (await isRepository(inner)) found.push(inner)
    }
    if (found.length > REPOSITORIES_INSIDE_MAX) return []
  }
  return found
}

/** The same for each of these folders; those with none are left out. In a session's folder, the changes of what was found can then be read. */
export async function repositoriesInside(folders: unknown): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {}
  for (const folder of Array.isArray(folders) ? folders.slice(0, 50) : []) {
    if (!isLocalPath(folder)) continue
    const inside = await findRepositoriesInside(folder)
    // Noted before the folder is known as a session's too: folderOk asks that each time it is read.
    noteRepositoriesInside(folder, inside)
    if (inside.length) found[folder] = inside
  }
  return found
}
