import { isDrivePath, isNetworkPath } from '@oyakata/core'

/** What a drag carries for other programs: they are given a copy of the file it names. */
export const DRAG_OUT = 'DownloadURL'

/**
 * The words that let another program (the file manager, a browser) take a copy of this file, or null for
 * one that has no path on this computer's own disks. `path` is the file's whole path.
 */
export function dragOutOf(path: string): string | null {
  if (isNetworkPath(path)) return null
  const drive = isDrivePath(path)
  if (!drive && !path.startsWith('/')) return null
  const steps = (drive ? path.replace(/\\/g, '/') : path).split('/')
  const name = steps.at(-1)!
  // The name ends at the first colon, and a line break would end the words.
  if (!name || /[:\r\n]/.test(name)) return null
  const place = steps.map((step, i) => (drive && i === 0 ? step : encodeURIComponent(step))).join('/')
  return `application/octet-stream:${name}:file://${drive ? '/' : ''}${place}`
}
