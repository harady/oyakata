import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseBlame, type BlameRow } from '@oyakata/core'
import { gitIn, repoOf } from './changes'

/** A file larger than this is not blamed. */
const BLAME_MAX = 1024 * 1024

/** Who last changed each line of a file (`path` from the repository's top); null when it is not said. */
export async function fileBlame(folder: string, path: string): Promise<BlameRow[] | null> {
  const repo = await repoOf(folder)
  if (!repo) return null
  const found = await lstat(join(repo.top, path)).catch(() => null)
  if (!found?.isFile() || found.size > BLAME_MAX) return null
  // Blaming the file on disk runs its clean filter, a program the repository names: such a file is left alone.
  const attrs = await gitIn(repo, ['check-attr', '-z', 'filter', '--', path], 10_000)
  const filter = attrs.ok ? attrs.out.split('\0')[2] : undefined
  if (filter !== 'unspecified' && filter !== 'unset') return null
  const out = await gitIn(repo, ['blame', '--porcelain', '--no-textconv', '--', path], 10_000)
  return out.ok ? parseBlame(out.out) : null
}
