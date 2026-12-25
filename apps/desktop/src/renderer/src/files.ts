// Files dropped or pasted on the app: where each one is on this computer, so
// an agent can be given its path. A pasted image with no file (a screenshot
// on the clipboard, an image dragged out of a web page) is saved first.

import { isImageFile, isPdfFile, type ChatAttachment, type FileLinkPosition } from '@oyakata/core'
import { useEffect, useState } from 'react'
import { farFile } from './farFile'
import { t } from './i18n'
import { askForText } from './outsideFiles'
import { mediaType } from '../../shared/mediaType'

export const PASTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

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

/** An image shown in the app's own viewer (see imageViewer.tsx). */
export interface ShownImage {
  /** The file, or for an image in the chat itself, what to call it. */
  path: string
  cwd?: string
  url: string
  /** An image in the chat (pasted, or a tool gave it) rather than a file the chat names. */
  inChat?: true
  /** For an image in the chat, the file a tool read it from, and when (see chatImagePath). */
  source?: string
  readAt?: number
  /** The chat it was opened from, which marks on it can be sent to. */
  sessionId?: string
  /** A frame of a video: the video file and the time in it, in seconds. The marks are sent with them. */
  frame?: { video: string; at: number }
  /** The chat's images in the order shown, when there are several: the viewer steps through them. */
  group?: { images: ShownImage[]; at: number }
}
export const SHOW_IMAGE_EVENT = 'oyakata:show-image'
export const SHOW_MEDIA_EVENT = 'oyakata:show-media'
export interface ShownMedia { path: string; cwd?: string; type: string; /** The chat it was opened from, which a marked frame of a video is sent to. */ sessionId?: string }

export function showMedia(path: string, cwd?: string, sessionId?: string): boolean {
  const type = mediaType(path)
  if (!type) return false
  window.dispatchEvent(new CustomEvent<ShownMedia>(SHOW_MEDIA_EVENT, { detail: { path, cwd, type, ...(sessionId ? { sessionId } : {}) } }))
  return true
}
export const OPEN_PDF_EVENT = 'oyakata:open-pdf'
export const OPEN_CHAT_EDITOR_EVENT = 'oyakata:open-chat-editor-file'

/** The conversation and pane that asked to open a path. */
export interface ChatFileOrigin {
  workbenchId: string
  paneId: string
  sessionId: string
}

export interface OpenChatEditor {
  editorPath: string
  /** When the person asked, by `performance.now()`: a tab of it closed since stays closed. */
  asked: number
  /** None for one a terminal names: it opens in the pane in use. */
  origin?: ChatFileOrigin
  position?: FileLinkPosition
}

/**
 * Opens a figure the agent showed in a tab of its own, in the preview tab a page of the folder
 * opens in: the figure's page is kept in the app's data and shown from there.
 */
export async function openFigureInTab(document: string, title: string, origin: ChatFileOrigin): Promise<boolean> {
  const asked = performance.now()
  const editorPath = await window.oyakata.saveHtmlFigure(document, title).catch(() => null)
  if (!editorPath) return false
  window.dispatchEvent(new CustomEvent<OpenChatEditor>(OPEN_CHAT_EDITOR_EVENT, { detail: { editorPath, asked, origin } }))
  return true
}

/** Images the app shows itself; other files open in the program the system picks. */
const VIEWABLE_IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i

/** The file a tool read an image of the chat from, and when, as its element names them. */
function readFrom(el: HTMLElement): Pick<ShownImage, 'source' | 'readAt'> {
  const source = el.dataset.viewerSource
  if (!source) return {}
  const at = Number(el.dataset.viewerReadAt)
  return Number.isFinite(at) && el.dataset.viewerReadAt ? { source, readAt: at } : { source }
}

/** Shows an image of the chat itself over the app, as a file the chat names is shown. */
export function showChatImage(url: string, name: string, from?: Element | null): void {
  const detail: ShownImage = { path: name, url, inChat: true, ...(from instanceof HTMLElement ? readFrom(from) : {}) }
  const sessionId = from?.closest<HTMLElement>('.chat')?.dataset.sessionId
  if (sessionId) detail.sessionId = sessionId
  // The other images of the same conversation (marked data-viewer-image), to step to with the arrow keys.
  const marked = [...(from?.closest('.chat')?.querySelectorAll<HTMLElement>('[data-viewer-url]') ?? [])]
  const images: ShownImage[] = []
  for (const el of marked) {
    const u = el.dataset.viewerUrl
    if (u && !images.some((i) => i.url === u)) images.push({ path: el.dataset.viewerName ?? '', url: u, inChat: true, ...readFrom(el) })
  }
  const at = images.findIndex((i) => i.url === url)
  if (images.length > 1 && at >= 0) detail.group = { images, at }
  window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail }))
}

/** Opens a PDF from a session's folder in the app's browser. */
export async function openPdf(path: string, cwd?: string): Promise<boolean> {
  const url = await window.oyakata.sessionPdfUrl(path, cwd).catch(() => null)
  if (!url) return false
  window.dispatchEvent(new CustomEvent(OPEN_PDF_EVENT, { detail: url }))
  return true
}

/**
 * Opens a file the chat or terminal names. Images and local PDFs use their viewers. With
 * `inEditor` (from a chat, and a link pressed in a terminal), a text file in that session's folder
 * opens in the editor, and one outside it opens there to read only. Otherwise use the app the
 * system picks. A relative path is taken from the session's folder.
 */
export async function openFile(path: string, cwd?: string, origin?: ChatFileOrigin, position?: FileLinkPosition, inEditor = origin !== undefined): Promise<string> {
  const asked = performance.now()
  if (farFile(path, cwd)) return openFarFile(path, cwd, origin, position)
  if (showMedia(path, cwd, origin?.sessionId)) return ''
  if (isPdfFile(path) && await openPdf(path, cwd)) return ''
  if (VIEWABLE_IMAGE.test(path)) {
    const url = await window.oyakata.imageFile(path, cwd).catch(() => null)
    if (url) {
      window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail: { path, cwd, url, ...(origin ? { sessionId: origin.sessionId } : {}) } }))
      return ''
    }
  }
  if (inEditor && cwd) {
    const editorPath = await window.oyakata.chatEditorPath(path, cwd).catch(() => null)
    if (editorPath) {
      window.dispatchEvent(new CustomEvent<OpenChatEditor>(OPEN_CHAT_EDITOR_EVENT, { detail: { editorPath, asked, origin, position } }))
      return ''
    }
  }
  // A page opens in the browser, as before.
  if (inEditor && !VIEWABLE_IMAGE.test(path) && !/\.html?$/i.test(path)) {
    const outside = await window.oyakata.readOutsideText(path, cwd).catch(() => null)
    if (outside && 'text' in outside) {
      askForText(outside.path, outside.real)
      window.dispatchEvent(new CustomEvent<OpenChatEditor>(OPEN_CHAT_EDITOR_EVENT, { detail: { editorPath: outside.path, asked, origin, position } }))
      return ''
    }
  }
  return window.oyakata.openFile(path, cwd)
}

export const NOT_FOUND_THERE = 'The file is not in the session’s folder on that machine, or the machine is not connected.'

/** A file on another machine: an image in the viewer, any other in the editor, to read. No program of this computer can open it. */
async function openFarFile(path: string, cwd?: string, origin?: ChatFileOrigin, position?: FileLinkPosition): Promise<string> {
  const asked = performance.now()
  if (VIEWABLE_IMAGE.test(path)) {
    const url = await window.oyakata.imageFile(path, cwd).catch(() => null)
    if (url) {
      window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail: { path, cwd, url, ...(origin ? { sessionId: origin.sessionId } : {}) } }))
      return ''
    }
  }
  const editorPath = await window.oyakata.chatEditorPath(path, cwd ?? '').catch(() => null)
  if (!editorPath) return NOT_FOUND_THERE
  window.dispatchEvent(new CustomEvent<OpenChatEditor>(OPEN_CHAT_EDITOR_EVENT, { detail: { editorPath, asked, origin, position } }))
  return ''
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

/** The pieces of the page watching each folder (the file list, open files): the main process watches it once for them all. */
const watching = new Map<string, Set<() => void>>()
let hearing: (() => void) | null = null

/**
 * Calls `changed` when something in a session's folder changes, until the function returned is
 * called. The folder is watched while anything on the page asks for it.
 */
export function watchFolder(folder: string, changed: () => void): () => void {
  hearing ??= window.oyakata.onFolderChanged((f) => {
    for (const l of watching.get(f) ?? []) l()
  })
  let listeners = watching.get(folder)
  if (!listeners) {
    listeners = new Set()
    watching.set(folder, listeners)
    void window.oyakata.watchFolder(folder)
  }
  listeners.add(changed)
  return () => {
    const now = watching.get(folder)
    if (!now?.delete(changed) || now.size) return
    watching.delete(folder)
    window.oyakata.unwatchFolder(folder)
  }
}

/** Shows a file the chat or a terminal names in its folder, or opens it in an editor. Resolves to why it could not, or ''. */
export function openFileWith(path: string, cwd: string | undefined, how: 'reveal' | 'editor' | `editor:${string}`, at?: { line: number; column?: number }): Promise<string> {
  return window.oyakata.openFile(path, cwd, how, at)
}

export interface EditorChoice {
  id: string
  label: string
}

/** The editors installed here, asked once: they rarely change while the app runs. */
let editorsAsked: Promise<EditorChoice[]> | null = null
let editorsKnown: EditorChoice[] | null = null
function askEditors(): Promise<EditorChoice[]> {
  editorsAsked ??= window.oyakata.editors().then(
    (list) => (editorsKnown = list),
    () => (editorsKnown = []),
  )
  return editorsAsked
}

/** The code editors installed here; empty until known. */
export function useEditors(): readonly EditorChoice[] {
  const [list, setList] = useState<readonly EditorChoice[]>(editorsKnown ?? [])
  useEffect(() => {
    let live = true
    void askEditors().then((l) => live && setList(l))
    return () => {
      live = false
    }
  }, [])
  return list
}

/** Whether the editors installed here are known: `useEditors` is empty until then. */
export function editorsKnownYet(): boolean {
  return editorsKnown !== null
}

/** The system's file manager, by its own name. */
export function fileManagerName(): string {
  const platform = window.oyakata.platform
  return platform === 'win32' ? t('File Explorer') : platform === 'darwin' ? 'Finder' : t('File manager')
}
