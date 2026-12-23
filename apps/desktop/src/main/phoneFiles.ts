// What a phone reads of a session's folder (see mobileFiles.ts in @oyakata/core): a folder's rows and
// a file's text or picture, to read only. Nothing outside the session's folder is given, also through
// a link on the way (the real paths are compared), and a link itself is not listed. Secrets and keys
// are neither listed nor read, and a large file is given from its start.

import { open, readdir, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { isNetworkPath, MOBILE_FILE_IMAGE_BYTES, MOBILE_FILE_TEXT_BYTES, MOBILE_FOLDER_MOST, phoneImageType, phoneNameHidden, phonePathHidden, type MobileFile, type MobileFolder } from '@oyakata/core'
import { realInside } from './drivePath'
import { readBoundedFile } from './readBoundedFile'

/** Whether a path relative to a folder stays in it (empty: the folder itself). */
const stays = (inside: string): boolean => inside !== '..' && !inside.startsWith('..' + sep) && !isAbsolute(inside)

/** The real path of `path` below `root`, and what it is below the real `root`; null when it is not inside or not there. */
async function within(root: string, path: string): Promise<{ real: string; inside: string } | null> {
  if (!isAbsolute(root) || isNetworkPath(root)) return null
  try {
    const [top, real] = await realInside(root, join(root, path))
    const inside = relative(top, real)
    return stays(inside) ? { real, inside } : null
  } catch {
    return null
  }
}

/** One folder of a session's folder (`sub` from its top, `''` for the top); null when it cannot be read. */
export async function phoneFolder(root: string, sub: string): Promise<MobileFolder | null> {
  const found = await within(root, sub)
  if (!found || phonePathHidden(found.inside)) return null
  try {
    if (!(await stat(found.real)).isDirectory()) return null
    const entries: MobileFolder['entries'] = []
    for (const d of await readdir(found.real, { withFileTypes: true })) {
      // A link is not shown: it may lead anywhere.
      if (d.isSymbolicLink() || phoneNameHidden(d.name)) continue
      if (d.isDirectory() || d.isFile()) entries.push({ name: d.name, folder: d.isDirectory() })
    }
    entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    return entries.length > MOBILE_FOLDER_MOST ? { entries: entries.slice(0, MOBILE_FOLDER_MOST), more: true } : { entries }
  } catch {
    return null
  }
}

/** One file of a session's folder, as text (its start, when it is long) or as a picture. */
export async function phoneFile(root: string, path: string): Promise<MobileFile> {
  const found = await within(root, path)
  // What a link on the way leads to counts as well: it may be a secret by another name.
  if (!found || !found.inside) return { kind: 'none', why: 'missing' }
  if (phonePathHidden(found.inside) || phonePathHidden(path)) return { kind: 'none', why: 'hidden' }
  try {
    const info = await stat(found.real)
    if (!info.isFile()) return { kind: 'none', why: 'missing' }
    const image = phoneImageType(basename(found.real))
    if (image) {
      if (info.size > MOBILE_FILE_IMAGE_BYTES) return { kind: 'none', why: 'large' }
      const data = await readBoundedFile(found.real, MOBILE_FILE_IMAGE_BYTES)
      return data ? { kind: 'image', mime: image, data: data.toString('base64') } : { kind: 'none', why: 'large' }
    }
    const file = await open(found.real, 'r')
    try {
      const buffer = Buffer.alloc(MOBILE_FILE_TEXT_BYTES)
      let size = 0
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, size)
        if (!bytesRead) break
        size += bytesRead
      }
      const head = buffer.subarray(0, size)
      if (head.includes(0)) return { kind: 'none', why: 'binary' }
      const cut = size === buffer.length && info.size > size
      // A character cut in two at the end is left out; text in another encoding is not shown as broken letters.
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(head, { stream: cut })
      } catch {
        return { kind: 'none', why: 'binary' }
      }
      return { kind: 'text', text: text.startsWith('\uFEFF') ? text.slice(1) : text, size: info.size, ...(cut ? { cut: true as const } : {}) }
    } finally {
      await file.close()
    }
  } catch {
    return { kind: 'none', why: 'missing' }
  }
}
