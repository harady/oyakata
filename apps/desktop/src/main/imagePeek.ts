import { realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import { nativeImage } from 'electron'
import { readBoundedFile } from './readBoundedFile'

/** What a hover over an image path in the chat shows: a small picture, the image's size and its file size. */
export interface ImagePeek {
  url: string
  width: number
  height: number
  bytes: number
}

/** The longest side of the small picture. */
const PEEK_SIDE = 192
/** A larger file is not read for a hover; it opens as before when clicked. */
const PEEK_MAX_BYTES = 8 * 1024 * 1024

/**
 * A small picture of an image a chat names, for a hover. Only files inside the session's folder:
 * a path in a reply must not make the app read elsewhere. PNG and JPEG are shrunk before they
 * leave this process; others (no way to read their size here) give nothing.
 */
export async function imagePeek(full: string | null, folder: unknown): Promise<ImagePeek | null> {
  if (!full || typeof folder !== 'string' || !folder) return null
  const kind = /\.(png|jpe?g)$/i.test(basename(full))
  if (!kind) return null
  try {
    const [real, root] = await Promise.all([realpath(full), realpath(folder)])
    const inside = relative(root, real)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
    const info = await stat(real)
    if (!info.isFile()) return null
    const bytes = await readBoundedFile(real, PEEK_MAX_BYTES)
    if (!bytes) return null
    const image = nativeImage.createFromBuffer(bytes)
    const { width, height } = image.getSize()
    if (!width || !height) return null
    const scale = Math.min(1, PEEK_SIDE / Math.max(width, height))
    const small = scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' }) : image
    return { url: `data:image/png;base64,${small.toPNG().toString('base64')}`, width, height, bytes: info.size }
  } catch {
    return null
  }
}
