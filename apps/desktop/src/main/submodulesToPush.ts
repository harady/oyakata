/**
 * The submodules whose commit a branch is about to name on origin while no remote of theirs is known to
 * have it: whoever clones the branch then cannot get them. Told from what was last fetched here, so a
 * remote may have one by now. Nothing is told of a submodule that cannot be read or is not checked out.
 */

import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { gitIn, repoOf, sameFolder, type Repo } from './changes'

const READ_MS = 10_000

export async function submodulesToPush(repo: Repo, head: string): Promise<string[]> {
  if (!await lstat(join(repo.top, '.gitmodules')).catch(() => null)) return []
  // Only those that the commits still to push moved: of a merge, what it brought to this branch.
  const moved = await gitIn(repo, ['log', '--no-show-signature', '--no-color', '--diff-merges=first-parent', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none', '--format=', '-z', head, '--not', '--remotes=origin', '--'], READ_MS)
  if (!moved.ok || moved.partial) return []
  const fields = moved.out.split('\0')
  const paths = new Set(fields.flatMap((field, i) => (/^\s*:\d{6} 160000 /.test(field) ? [fields[i + 1]!] : [])))
  if (!paths.size) return []
  // What the branch names now, not what a commit on the way did.
  const now = await gitIn(repo, ['ls-tree', '--full-tree', '-z', head, '--', ...paths], READ_MS)
  if (!now.ok) return []
  const named = now.out.split('\0').flatMap((entry) => {
    const [, commit, path] = /^160000 commit ([0-9a-f]+)\t([^]+)$/.exec(entry) ?? []
    return commit && path ? [{ commit, path }] : []
  })
  const missing = await Promise.all(named.map(async ({ commit, path }) => {
    const folder = join(repo.top, path)
    const submodule = await repoOf(folder)
    if (!submodule || !sameFolder(submodule.top, folder)) return []
    const here = await gitIn(submodule, ['rev-list', '-n', '1', commit, '--not', '--remotes', '--'], READ_MS)
    return here.ok && here.out.trim() ? [path] : []
  }))
  return missing.flat()
}
