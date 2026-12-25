import { fileLinkTarget, isNetworkPath } from '@oyakata/core'
import { mediaType } from '../../shared/mediaType.ts'

/** The local path an image's address names, or null: a path as written, or a file address on this computer (read once, so %2520 stays a file named %20). */
function localPath(src: string): string | null {
  let path: string | null
  if (/^file:\/\//i.test(src)) {
    try {
      const url = new URL(src)
      // An address with another computer's name is not a file here.
      if (url.protocol !== 'file:' || (url.hostname && url.hostname.toLowerCase() !== 'localhost')) return null
      path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:)/i, '')
    } catch {
      return null
    }
  } else {
    path = fileLinkTarget(src)
  }
  return path && !isNetworkPath(path) ? path : null
}

const named = (src: string, is: (path: string) => boolean): string | null => {
  const path = localPath(src)
  return path && is(path) ? path : null
}

export const isVideoPath = (path: string): boolean => !!mediaType(path)?.startsWith('video/')
export const isPicturePath = (path: string): boolean => /\.(png|jpe?g|gif|webp|svg)$/i.test(path)

/** The local path an image's address names when it is a video, or null. */
export const videoPath = (src: string): string | null => named(src, isVideoPath)

/** The same when it is a picture. */
export const picturePath = (src: string): string | null => named(src, isPicturePath)
