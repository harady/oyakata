// The file a permission card names, as a path in the session's folder: short enough to read on a phone.
// What the person allows hangs on it, so it is shortened only when the file is surely where the short
// path says: no link on the way, no "..", nothing that could not be looked at. Else the card keeps the
// whole path.

import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { isHere } from '@oyakata/core'
import { realPlace } from './drivePath.ts'

const windows = process.platform === 'win32'
const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b)

/** The path of `file` in `folder`; '' when it is not in it. */
function inside(folder: string, file: string): string {
  const path = relative(folder, file)
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path) ? '' : path
}

/** Names that are read otherwise than they are written: Windows drops dots and spaces at the end and takes a stream after a colon; a sign that is not seen can turn the text around. */
const misread = (path: string) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) || (windows && path.split(sep).some((name) => /[. ]$|:/.test(name)))

/** `file` as a path in `folder`, or null when it is not surely there. A file not made yet is where the folder it goes in is. */
export async function approvalPlace(folder: string, file: string): Promise<string | null> {
  if (!isHere(folder) || !isAbsolute(folder) || !isAbsolute(file)) return null
  if (file.split(windows ? /[\\/]/ : '/').some((name) => name === '..' || name === '.')) return null
  try {
    const root = await realPlace(folder)
    const whole = normalize(file)
    const path = inside(normalize(folder), whole) || inside(root, whole)
    if (!path || misread(path)) return null
    for (let at = path; ; at = dirname(at)) {
      const place = join(root, at)
      const there = await lstat(place).then((found) => found, (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (!there) {
        if (at === '.') return null
        continue
      }
      // A link says so here; one on the way to it, by a real path that is another.
      return !there.isSymbolicLink() && (at === path || there.isDirectory()) && same(await realPlace(place), place) ? path : null
    }
  } catch {
    return null
  }
}
