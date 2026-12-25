// What the edited files of a folder hold, kept before their changes are discarded (see filesBefore.ts):
// the lines the person wrote before the agent's go with them. New files are not: they go to the trash.

import { lstat, realpath } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { changesOwner, type Unkept } from '../shared/filesBefore.ts'
import { disabledFilters, exactIndexPathspec, gitIn, repoOf, type Repo } from './changes.ts'
import { keepFilesBefore, settleFilesBefore } from './filesBefore.ts'

/** Discards with `run` once what the files hold is kept, or says which could not be, unless `unkeptToo`. `changed`: told when what is kept did. */
export async function keptBeforeDiscard<T>(folder: unknown, paths: readonly unknown[], unkeptToo: boolean, run: () => Promise<T>, changed: () => void): Promise<T | Unkept> {
  // What is wrong with the request is for the discard to say.
  const repo = typeof folder === 'string' && paths.length && paths.every((path) => typeof path === 'string') ? await repoOf(folder).catch(() => null) : null
  if (!repo) return run()
  const top = await realpath(repo.top)
  // In the repository only, as Git names them: the discard refuses any other.
  const files = (paths as string[]).map((path) => resolve(top, path)).filter((file) => file.startsWith(top.endsWith(sep) ? top : top + sep))
  const { id, unkept } = await keepFilesBefore(changesOwner(folder as string), files, unkeptToo)
  if (!id && !unkeptToo) return { unkept }
  try {
    return await run()
  } finally {
    if (id) {
      await settleFilesBefore(id, (file) => asDiscardLeft(repo, top, file))
      changed()
    }
  }
}

/**
 * Whether a file is as a discard leaves it: as Git has it in the index (its blob, through the same
 * line-ending conversion, which Git takes from the file's own place, named with forward slashes:
 * with backslashes, or as a --path, it is not found in the folder and none is applied), or gone when Git has none. One an agent wrote while the discard ran is
 * not, nor is one the discard passed over as it had changed already.
 */
async function asDiscardLeft(repo: Repo, top: string, file: string): Promise<boolean> {
  const path = relative(top, file).split(sep).join('/')
  const listed = await gitIn(repo, ['ls-files', '--stage', '-z', '--', exactIndexPathspec(path)])
  if (!listed.ok) return false
  const blob = /^\d{6} ([0-9a-f]{40,64}) 0\t/.exec(listed.out)?.[1]
  if (!blob) return !(await lstat(file).then(() => true, () => false))
  const filters = await disabledFilters(repo, false)
  if (filters === 'failed') return false
  const hashed = await gitIn(repo, [...filters, 'hash-object', '--', file.split(sep).join('/')])
  return hashed.ok && hashed.out.trim() === blob
}
