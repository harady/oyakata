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

/** An SVG's first element, after its XML declaration, comments and document type when it has them. */
function beginsAsSvg(text: string): boolean {
  let rest = text.replace(/^\ufeff/, '').trimStart()
  for (const [start, end] of [['<?', '?>'], ['<!--', '-->'], ['<!DOCTYPE', '>'], ['<!--', '-->']] as const) {
    while (rest.startsWith(start)) {
      const at = rest.indexOf(end)
      if (at < 0) return false
      rest = rest.slice(at + end.length).trimStart()
    }
  }
  return /^<(?:\w+:)?svg[\s>]/i.test(rest)
}

/** Whether what is in a data URL is the kind of image its type says, by how it begins. */
export function isImageData(url: string): boolean {
  const comma = url.indexOf(',')
  const begins = Buffer.from(url.slice(comma + 1, comma + 1 + 8192), 'base64')
  const latin = begins.toString('latin1')
  switch (url.slice(5, url.indexOf(';'))) {
    case 'image/png': return latin.startsWith('\x89PNG\r\n\x1a\n')
    case 'image/jpeg': return latin.startsWith('\xff\xd8\xff')
    case 'image/gif': return /^GIF8[79]a/.test(latin)
    case 'image/webp': return /^RIFF[^]{4}WEBP/.test(latin)
    case 'image/svg+xml': return beginsAsSvg(begins.toString('utf8'))
    default: return false
  }
}

/** Largest image shown in the app (a message box thumbnail, the image viewer); a larger one opens elsewhere. */
export const IMAGE_PREVIEW_MAX = 8 * 1024 * 1024
