/**
 * What the submodules of a worktree hold. Git deletes a worktree with submodules only by force, and
 * keeps their repositories inside the worktree's own part of the main one, so a commit or a stash made
 * in one is gone with the worktree. Git's status of the worktree does not tell: a commit made in a
 * submodule and recorded in the worktree's branch leaves both clean.
 */

import { existsSync } from 'node:fs'
import { lstat, opendir, readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { git, skippedChanges } from './worktrees'

export interface Submodule {
  /** Its folder in the worktree, or git's name for it when it is not checked out there. */
  name: string
  gitDir: string
  /** Where it is checked out; null when only its repository is left. */
  folder: string | null
  /** Entries marked assume-unchanged or skip-worktree in this checkout. */
  skipped: string[]
}

export interface SubmoduleWork {
  submodules: Submodule[]
  /** Files changed or not in git, from the worktree's folder on. */
  changes: string[]
  /** Files and folders git ignores (a folder ends with a slash). */
  ignored: string[]
  /** The submodules with commits or stashes that are on no remote of theirs. */
  onlyHere: string[]
}

const key = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))

async function read(cwd: string, args: string[], timeout = 30_000): Promise<string> {
  const result = await git(cwd, args, timeout, undefined, { localObjectsOnly: true })
  if (!result.ok) throw new Error(result.err.trim() || 'Git could not read a submodule.')
  return result.out
}

/** The repositories under a `modules` folder of git's: a submodule's name can have slashes in it. */
async function repositoriesUnder(folder: string, name = ''): Promise<{ name: string; gitDir: string }[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const names = new Set(entries.map((entry) => entry.name))
  if (name && names.has('HEAD') && names.has('objects')) {
    return [{ name, gitDir: folder }, ...(await repositoriesUnder(join(folder, 'modules'), name))]
  }
  const found = []
  for (const entry of entries) {
    if (entry.isDirectory()) found.push(...(await repositoriesUnder(join(folder, entry.name), name ? `${name}/${entry.name}` : entry.name)))
  }
  return found
}

/** Git treats an uninitialized submodule as clean even if someone has put files in its folder. */
async function hasContents(path: string): Promise<boolean> {
  const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!entry) return false
  if (!entry.isDirectory()) return true
  const folder = await opendir(path)
  try {
    return (await folder.read()) !== null
  } finally {
    await folder.close()
  }
}

/**
 * The submodules of a worktree, those in them too: checked out, or with only their repository left
 * (after `git submodule deinit`, or on another branch). With `changes`, also name nonempty folders
 * where a submodule is not checked out. Throws when they cannot be read.
 */
export async function submodulesOf(worktree: string, changes?: string[]): Promise<Submodule[]> {
  const found = new Map<string, Submodule>()
  const checkedOut = async (folder: string, skipped?: string[]): Promise<void> => {
    // Keep the skipped entries while looking for nested submodules, without reading each index twice.
    for (const entry of (await read(folder, ['ls-files', '-v', '-s', '-z'])).split('\0')) {
      if (!entry.startsWith('160000 ', 2)) {
        if (skipped && /^[a-zS] /.test(entry)) skipped.push(entry)
        continue
      }
      const at = join(folder, entry.slice(entry.indexOf('\t') + 1))
      if (!existsSync(join(at, '.git'))) {
        if (changes && await hasContents(at)) changes.push(relative(worktree, at).replaceAll('\\', '/') + '/')
        continue
      }
      const gitDir = (await read(at, ['rev-parse', '--absolute-git-dir'])).trim()
      if (found.has(key(gitDir))) continue
      const submodule: Submodule = { name: relative(worktree, at).replaceAll('\\', '/'), gitDir, folder: at, skipped: [] }
      found.set(key(gitDir), submodule)
      await checkedOut(at, submodule.skipped)
    }
  }
  await checkedOut(worktree)
  const own = (await read(worktree, ['rev-parse', '--absolute-git-dir'])).trim()
  for (const { name, gitDir } of await repositoriesUnder(join(own, 'modules'))) {
    if (!found.has(key(gitDir))) found.set(key(gitDir), { name, gitDir, folder: null, skipped: [] })
  }
  return [...found.values()]
}

/**
 * What would go with the submodules. A commit counts when no remote-tracking branch has it, also one
 * on a detached HEAD, which is how git leaves a submodule. Tags are not counted: a remote's tags are
 * often on no branch. Nor is one that only the reflog has, as after `git submodule update` moved on
 * from a commit made on a detached HEAD. Throws when it cannot be found out.
 */
export async function submoduleWork(worktree: string): Promise<SubmoduleWork> {
  const changes: string[] = []
  const submodules = await submodulesOf(worktree, changes)
  const work: SubmoduleWork = { submodules, changes, ignored: [], onlyHere: [] }
  for (const { name, gitDir, folder, skipped } of submodules) {
    if (folder) {
      // Its own settings can have git say less: all is asked for here.
      const status = await read(folder, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'])
      const prefix = relative(worktree, folder).replaceAll('\\', '/') + '/'
      const entries = status.split('\0')
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!
        if (entry.length < 4) continue
        // A rename or copy is followed by the name it had.
        if (entry[0] === 'R' || entry[0] === 'C') i++
        const file = prefix + entry.slice(3)
        if (entry.startsWith('!!')) work.ignored.push(file)
        else work.changes.push(file)
      }
      // Removing a worktree with submodules requires force, so git will not check these edits.
      for (const file of await skippedChanges(folder, skipped)) {
        if (!work.changes.includes(prefix + file)) work.changes.push(prefix + file)
      }
    }
    const args = ['rev-list', '-n', '1', '--exclude=refs/tags/*', '--all', '--not', '--remotes']
    // Only its repository is left: the folder it names as its own is not there to run in.
    const commit = folder ? await read(folder, args) : await read(gitDir, ['--git-dir=.', '--work-tree=.', ...args])
    if (commit.trim()) work.onlyHere.push(name)
  }
  return work
}
