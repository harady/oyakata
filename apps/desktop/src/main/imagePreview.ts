// An image file as a data URL, to show in the app.

import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { readBoundedFile } from './readBoundedFile'

/** A small picture of an image file for the message box, as a data URL; null when it is not one or too large. */
export async function imagePreview(path: string): Promise<string | null> {
  // SVG too: it is shown in an <img>, where its scripts do not run.
  const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }
  const type = types[basename(path).split('.').pop()?.toLowerCase() ?? '']
  if (!type) return null
  try {
    // Looked at before it is read: a huge file, or a pipe or device named like an image,
    // would otherwise hold up the app while it is read.
    if (!(await stat(path)).isFile()) return null
    const bytes = await readBoundedFile(path, IMAGE_PREVIEW_MAX)
    return bytes ? `data:${type};base64,${bytes.toString('base64')}` : null
  } catch {
    return null
  }
}

/** Largest image shown in the app (a message box thumbnail, the image viewer); a larger one opens elsewhere. */
export const IMAGE_PREVIEW_MAX = 8 * 1024 * 1024
