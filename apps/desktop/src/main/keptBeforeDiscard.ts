// What the edited files of a folder hold, kept before their changes are discarded (see filesBefore.ts):
// the lines the person wrote before the agent's go with them. New files are not: they go to the trash.

import { realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { changesOwner, type Unkept } from '../shared/filesBefore.ts'
import { repoOf } from './changes.ts'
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
      await settleFilesBefore(id)
      changed()
    }
  }
}
