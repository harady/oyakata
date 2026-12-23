// A mark on a worktree made on another machine for the app: a word of its own, in what git keeps of
// the worktree (`.git/worktrees/<name>/`), and beside the worktree in the app's list. Before the
// worktree is deleted the two are compared, so that nothing else goes in its place: another
// worktree put at its path since, or another machine that now answers to the same name.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, normalize, resolve } from 'node:path'
import { git, sameFolder } from './worktrees'

const FILE = 'oyakata-worktree'

/** Marks the worktree at `path`; null when that cannot be. */
export async function markWorktree(path: string): Promise<string | null> {
  const kept = await git(path, ['rev-parse', '--absolute-git-dir'], 10_000)
  if (!kept.ok) return null
  const mark = randomUUID()
  try {
    await writeFile(join(normalize(kept.out.trim()), FILE), `${mark}\n`)
    return mark
  } catch {
    return null
  }
}

/**
 * Whether the worktree of `root` at `path` is the one marked so: `gone` when git has none of that
 * mark and nothing is at the path either, `other` for anything else there.
 */
export async function markedWorktree(root: string, path: string, mark: string): Promise<'there' | 'gone' | 'other'> {
  const none = existsSync(path) ? 'other' : 'gone'
  const common = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'], 10_000)
  if (!common.ok) return none
  const all = join(normalize(common.out.trim()), 'worktrees')
  for (const name of await readdir(all).catch(() => [])) {
    if ((await readFile(join(all, name, FILE), 'utf8').catch(() => '')).trim() !== mark) continue
    const at = (await readFile(join(all, name, 'gitdir'), 'utf8').catch(() => '')).trim()
    // Git can be set to write it from its own folder on.
    return at && sameFolder(dirname(resolve(all, name, at)), path) ? 'there' : 'other'
  }
  return none
}
