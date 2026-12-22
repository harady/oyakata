// A paused video's picture, handed to the image viewer so that marks and notes can be put on it
// (see imageViewer.tsx). The video file is named in the message with the time of the frame; the
// video itself is never sent.

import { SHOW_IMAGE_EVENT, type ShownImage } from './files'

/** The longest side of the frame kept; a larger video is scaled down. */
const MAX_SIDE = 4096

/** Opens the frame the video shows now in the image viewer, to be marked for the chat; false if it cannot be read. */
export function annotateVideoFrame(video: HTMLVideoElement, path: string, cwd: string | undefined, sessionId: string | undefined): boolean {
  if (!video.videoWidth || !video.videoHeight) return false
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/png')
    const name = path.split(/[\\/]/).pop() || 'video'
    const full = /^([a-z]:|[\\/])/i.test(path) || !cwd ? path : `${cwd.replace(/[\\/]+$/, '')}/${path}`
    const detail: ShownImage = { path: name, url, inChat: true, frame: { video: full, at: video.currentTime }, ...(sessionId ? { sessionId } : {}) }
    window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail }))
    return true
  } catch {
    // A picture the page may not read.
    return false
  }
}
