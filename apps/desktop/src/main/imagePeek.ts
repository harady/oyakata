import { stat } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import { nativeImage } from 'electron'
import { realInside } from './drivePath'
import { readBoundedFile } from './readBoundedFile'
import { declaredSize } from './imageHeader'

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
/** An image declaring more pixels than this is not decoded: a small file can declare a huge picture. */
const PEEK_MAX_PIXELS = 40_000_000
/** The pictures kept, newest last, so that resting on the same path again reads nothing. */
const PEEK_KEPT = 8

const kept = new Map<string, ImagePeek | null>()
/** One picture is made at a time: sweeping the mouse over many paths must not queue many decodes. */
let busy: Promise<unknown> = Promise.resolve()

async function make(real: string, size: number): Promise<ImagePeek | null> {
  const bytes = await readBoundedFile(real, PEEK_MAX_BYTES)
  if (!bytes) return null
  const declared = declaredSize(bytes)
  if (!declared || !declared.width || !declared.height || declared.width * declared.height > PEEK_MAX_PIXELS) return null
  const image = nativeImage.createFromBuffer(bytes)
  const { width, height } = image.getSize()
  if (!width || !height) return null
  const scale = Math.min(1, PEEK_SIDE / Math.max(width, height))
  const small = scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' }) : image
  return { url: `data:image/png;base64,${small.toPNG().toString('base64')}`, width, height, bytes: size }
}

/**
 * A small picture of an image a chat names, for a hover. Only files inside the session's folder:
 * a path in a reply must not make the app read elsewhere. PNG and JPEG are shrunk before they
 * leave this process; others (no way to read their size here) give nothing.
 */
export async function imagePeek(full: string | null, folder: unknown): Promise<ImagePeek | null> {
  if (!full || typeof folder !== 'string' || !folder) return null
  if (!/\.(png|jpe?g)$/i.test(basename(full))) return null
  try {
    const [root, real] = await realInside(folder, full)
    const inside = relative(root, real)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
    const info = await stat(real)
    if (!info.isFile()) return null
    const key = `${real}\n${info.mtimeMs}\n${info.size}`
    if (kept.has(key)) {
      const again = kept.get(key)!
      kept.delete(key)
      kept.set(key, again)
      return again
    }
    const turn = busy.then(() => make(real, info.size), () => make(real, info.size))
    busy = turn.catch(() => null)
    const made = await turn
    kept.set(key, made)
    if (kept.size > PEEK_KEPT) kept.delete(kept.keys().next().value!)
    return made
  } catch {
    return null
  }
}
