import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'

/** Real paths have the filesystem's casing and follow links before the comparison. */
export async function isInRealDirectory(path: string, directory: string): Promise<boolean> {
  try {
    const [actual, root] = await Promise.all([realpath(path), realpath(directory)])
    const prefix = root.endsWith(sep) ? root : root + sep
    return actual === root || actual.startsWith(prefix)
  } catch {
    return false
  }
}
