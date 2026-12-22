// What a phone is shown of the uncommitted changes, in one short word: which files, how many lines,
// and what is in them. A commit from a phone is made only if the folder still gives the same word.

import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BranchFile } from '@oyakata/core'

/** A file larger than this is told by its size and time, not read. */
const READ_MAX = 2 * 1024 * 1024

export async function commitStamp(top: string, files: readonly BranchFile[], more: boolean): Promise<string> {
  const hash = createHash('sha256')
  hash.update(JSON.stringify([files.length, more]))
  for (const f of files) {
    let seen: string
    try {
      const path = join(top, ...f.path.split('/'))
      const info = await lstat(path)
      seen = info.isFile() && info.size <= READ_MAX ? createHash('sha256').update(await readFile(path)).digest('hex') : `${info.size}:${info.mtimeMs}`
    } catch {
      seen = 'gone'
    }
    hash.update(JSON.stringify([f.path, f.oldPath ?? '', f.added, f.removed, seen]))
  }
  return hash.digest('hex').slice(0, 20)
}
