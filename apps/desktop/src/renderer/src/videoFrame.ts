// A paused video's picture, handed to the image viewer so that marks and notes can be put on it
// (see imageViewer.tsx). The video file is named in the message with the time of the frame; the
// video itself is never sent.

import { useEffect, useState, type RefObject } from 'react'
import { SHOW_IMAGE_EVENT, type ShownImage } from './files'

/** The longest side of the frame kept; a larger video is scaled down. */
const MAX_SIDE = 4096

/** A frame can be taken when the video is paused, not seeking, not failed, and has a picture to show. */
export function canMarkFrame(video: HTMLVideoElement): boolean {
  return video.paused && !video.seeking && !video.error && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0
}

/** Whether the video can give a frame now, kept up as it plays, seeks and fails (src: what to look again at when it changes). */
export function useFrameReady(video: RefObject<HTMLVideoElement | null>, src: unknown): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const element = video.current
    if (!element) { setReady(false); return }
    const update = () => setReady(canMarkFrame(element))
    const events = ['play', 'pause', 'seeking', 'seeked', 'loadeddata', 'canplay', 'error', 'emptied', 'waiting'] as const
    for (const name of events) element.addEventListener(name, update)
    update()
    return () => { for (const name of events) element.removeEventListener(name, update) }
  }, [video, src])
  return ready
}

/** Opens the frame the video shows now in the image viewer, to be marked for the chat; false if it cannot be read. */
export function annotateVideoFrame(video: HTMLVideoElement, path: string, cwd: string | undefined, sessionId: string | undefined): boolean {
  if (!canMarkFrame(video)) return false
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/png')
    const name = path.split(/[\\/]/).pop() || 'video'
    // A path under the home folder (~/…) is named as written, as the player reads it the same way.
    const full = /^([a-z]:|[\\/]|~[\\/])/i.test(path) || !cwd ? path : `${cwd.replace(/[\\/]+$/, '')}/${path}`
    const detail: ShownImage = { path: name, url, inChat: true, frame: { video: full, at: video.currentTime }, ...(sessionId ? { sessionId } : {}) }
    window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail }))
    return true
  } catch {
    // A picture the page may not read.
    return false
  }
}
