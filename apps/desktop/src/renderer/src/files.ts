// Files dropped or pasted on the app: where each one is on this computer, so
// an agent can be given its path. A pasted image with no file (a screenshot
// on the clipboard, an image dragged out of a web page) is saved first.

import { isImageFile, type ChatAttachment } from '@oyakata/core'

const PASTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export interface DroppedFile extends ChatAttachment {
  name: string
}

/** A dropped or pasted file with its path, or null for something that has none (a folder that could not be read). */
export async function droppedFile(file: File): Promise<DroppedFile | null> {
  const image = PASTED_IMAGE_TYPES.has(file.type) || isImageFile(file.name)
  let path = window.oyakata.pathForFile(file)
  if (!path) {
    if (!PASTED_IMAGE_TYPES.has(file.type)) return null
    path = (await window.oyakata.saveAttachment(new Uint8Array(await file.arrayBuffer()), file.type)) ?? ''
    if (!path) return null
  }
  const name = file.name || path.split(/[\\/]/).pop() || path
  return { path, image, name }
}

/**
 * Opens a file the chat names: an edited file, and later a path in a message. This is the one
 * way the app opens a file, so a later in-app view replaces it in one place. A relative path
 * is taken from the session's folder. Resolves to why it could not, or '' when it did.
 */
export function openFile(path: string, cwd?: string): Promise<string> {
  return window.oyakata.openFile(path, cwd)
}

/** Answers to "is this file there?" for the chat, each kept a while so a reply asks once. */
const existing = new Map<string, Promise<boolean>>()
const EXISTS_FRESH_MS = 30_000

/** Whether a file the chat names is on disk (a relative path from the session's folder). */
export function fileExists(path: string, cwd?: string): Promise<boolean> {
  const key = `${cwd ?? ''}\0${path}`
  let check = existing.get(key)
  if (!check) {
    check = window.oyakata.fileExists(path, cwd).catch(() => false)
    existing.set(key, check)
    // A file made later gets its link once this answer is forgotten.
    setTimeout(() => existing.delete(key), EXISTS_FRESH_MS)
  }
  return check
}

/** All of them, in order, leaving out any that have no path. */
export async function droppedFiles(files: readonly File[]): Promise<DroppedFile[]> {
  const list = await Promise.all(files.map(droppedFile))
  return list.filter((f): f is DroppedFile => f !== null)
}
