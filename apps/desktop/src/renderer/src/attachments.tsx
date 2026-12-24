// Files and images waiting in a message box (the chat's, and the New session page's) until
// the message is sent: dropped, pasted or chosen, shown as small pictures or names, each
// with × to take it out again.

import { useState, type DragEvent } from 'react'
import { isImageFile, type ChatAttachment } from '@oyakata/core'
import { droppedFile } from './files'
import { t } from './i18n'

/** A file in the message box: where it is, and a small picture of it when it is an image. */
export interface PendingAttachment extends ChatAttachment {
  id: number
  name: string
  preview?: string
  /** The saved copy; files attached from disk also keep their original path until reloaded. */
  draft?: { id: string; path: string }
  temporary?: boolean
  /** A folder: the agent is given where it is, and nothing in it is sent. */
  folder?: true
  /** Its size in bytes, when known. */
  size?: number
}

let nextAttachmentId = 1
/** Images larger than this are attached without a picture in the box. */
const PREVIEW_MAX_BYTES = 8 * 1024 * 1024

function readDataUrl(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined)
    reader.onerror = () => resolve(undefined)
    reader.readAsDataURL(file)
  })
}

/**
 * A dropped or pasted file, ready to send. A file on disk is sent by its path;
 * a pasted image with no file (a screenshot on the clipboard) is saved first.
 * Null for something that is neither (a pasted folder that could not be read).
 */
async function pendingAttachment(file: File): Promise<PendingAttachment | null> {
  const found = await droppedFile(file)
  if (!found) return null
  if (window.oyakata.pathForFile(file) && (await window.oyakata.isFolder(found.path).catch(() => false))) return folderAttachment(found.path, found.name)
  const preview = found.image && file.size <= PREVIEW_MAX_BYTES ? await readDataUrl(file) : undefined
  return { ...found, id: nextAttachmentId++, preview, size: file.size }
}

/** A folder waiting in a message box; `draft` as in PendingAttachment. */
export const folderAttachment = (path: string, name: string, draft?: PendingAttachment['draft']): PendingAttachment => ({ id: nextAttachmentId++, path, name, image: false, folder: true, size: 0, ...(draft ? { draft } : {}) })

/** Files chosen in a dialog: they have paths already; images get a small picture. */
export function pickedAttachment(path: string): Promise<PendingAttachment> {
  const image = isImageFile(path)
  return (image ? window.oyakata.imagePreview(path) : Promise.resolve(null)).then((preview) => ({
    id: nextAttachmentId++,
    path,
    image,
    name: path.split(/[\\/]/).pop() || path,
    preview: preview ?? undefined,
  }))
}

/** A message box's attachments, with ways to add files (dropped, pasted or chosen) and take them out. */
export function useAttachments(initial: readonly PendingAttachment[] = [], make: (file: File) => Promise<PendingAttachment | null> = pendingAttachment) {
  const [attachments, setAttachments] = useState<PendingAttachment[]>(() => [...initial])
  // Files still being read (a pasted image is saved first): what is sent waits for them.
  const [reading, setReading] = useState(0)
  // Whether the last files added left one out (one that could not be made ready).
  const [failed, setFailed] = useState(false)
  // A file already in the box is not added twice.
  const add = (adding: Promise<readonly (PendingAttachment | null)[]>, count = 1) => {
    setReading((n) => n + count)
    setFailed(false)
    void adding
      .then((added) => {
        const found = added.filter((a): a is PendingAttachment => a !== null)
        if (found.length < added.length) setFailed(true)
        if (found.length) setAttachments((now) => [...now, ...found.filter((a) => !now.some((n) => n.path === a.path))])
      })
      .finally(() => setReading((n) => n - count))
  }
  return {
    attachments,
    /** True while dropped or pasted files are still being read; send once it turns false. */
    loading: reading > 0,
    /** How many files are still being read. */
    reading,
    /** The last files added left one out. */
    failed,
    addFiles: (files: readonly File[]) => add(Promise.all(files.map(make)), files.length),
    remove: (id: number) => setAttachments((now) => now.filter((a) => a.id !== id)),
    /** Forgets that a file was left out (once the message is sent, or the box is cleared). */
    clearFailed: () => setFailed(false),
  }
}

/**
 * Told (on the window) to put files in a chat's message box, as if dropped on it: detail
 * `{ sessionId, paths }` or `{ sessionId, files }` (files made in the app, such as an image with
 * marks on it). Only a chat shown takes them (see chatTakesFiles).
 */
export const ATTACH_EVENT = 'oyakata:attach-to-chat'

/** Whether a session shows as a chat now, with its message box open to files. */
export function chatTakesFiles(sessionId: string): boolean {
  const box = document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(sessionId)}"] .composer-box textarea`)
  return Boolean(box && !box.disabled)
}

/**
 * The kind of data an image of the chat carries when dragged (see dragChatImage): JSON of
 * DraggedChatImage. A message box takes it as the image's path, not the picture.
 */
export const CHAT_IMAGE_DRAG = 'application/x-oyakata-chat-image'

/** An image of the chat being dragged: its address (or a pasted one's data URL), and the file a tool read it from, and when. */
export interface DraggedChatImage {
  image: string
  source?: string
  readAt?: number
}

/** Told (on the window) when a message box has taken an image of the chat dropped on it. */
export const CHAT_IMAGE_TAKEN_EVENT = 'oyakata:chat-image-taken'

/** Starts dragging an image of the chat, to drop on a message box. */
export function dragChatImage(e: DragEvent<HTMLElement>, image: DraggedChatImage): void {
  e.dataTransfer.setData(CHAT_IMAGE_DRAG, JSON.stringify(image))
  e.dataTransfer.effectAllowed = 'copy'
}

function draggedChatImage(e: DragEvent<HTMLElement>): DraggedChatImage | null {
  try {
    const data: unknown = JSON.parse(e.dataTransfer.getData(CHAT_IMAGE_DRAG))
    const { image, source, readAt } = (data ?? {}) as Record<string, unknown>
    if (typeof image !== 'string') return null
    return { image, ...(typeof source === 'string' ? { source, ...(typeof readAt === 'number' ? { readAt } : {}) } : {}) }
  } catch {
    return null
  }
}

/**
 * Dropping files on an area: whether something is being dragged over it, and the handlers
 * to put on it. Only files count; dragged text is left to the box. With `onChatImage`, an image
 * of the chat dragged from a conversation is taken too, over the message box only (so letting
 * go of it where it was picked up does nothing): `takingImage` while one is over it.
 */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true, onChatImage?: (image: DraggedChatImage) => void) {
  const [dropping, setDropping] = useState(false)
  const [takingImage, setTakingImage] = useState(false)
  const hasFiles = (e: DragEvent<HTMLElement>) => enabled && e.dataTransfer.types.includes('Files')
  const hasImage = (e: DragEvent<HTMLElement>) => enabled && !!onChatImage && e.dataTransfer.types.includes(CHAT_IMAGE_DRAG)
  const overBox = (e: DragEvent<HTMLElement>) => e.target instanceof Element && e.target.closest('.composer') !== null
  return {
    dropping,
    takingImage,
    handlers: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (hasImage(e)) {
          const over = overBox(e)
          setTakingImage(over)
          if (!over) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          return
        }
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setDropping(false)
        setTakingImage(false)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (hasImage(e)) {
          setTakingImage(false)
          const image = overBox(e) ? draggedChatImage(e) : null
          if (!image) return
          e.preventDefault()
          onChatImage!(image)
          window.dispatchEvent(new Event(CHAT_IMAGE_TAKEN_EVENT))
          return
        }
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(false)
        onFiles(Array.from(e.dataTransfer.files))
      },
    },
  }
}

/** An attachment the agent gets by its path though it is an image (an image of the chat, see addNamedImages). */
export function namedImage(a: PendingAttachment): boolean {
  return !a.image && !a.folder && isImageFile(a.name)
}

const FolderMark = () => (
  <svg className="attachment-folder" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
    <path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.5 1.7H13c.7 0 1.2.5 1.2 1.2v6c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z" />
  </svg>
)

/**
 * The files waiting in a message box: a small picture for an image, the name otherwise, and × to take
 * one out. `warning` gives why a file will not reach the agent as it is, shown on it.
 */
export function AttachmentList(props: {
  attachments: readonly PendingAttachment[]
  onRemove: (id: number) => void
  warning?: (a: PendingAttachment) => string | undefined
  /** Shows a file of the box, resolving to why it could not, or ''; a press on it does nothing without. */
  onOpen?: (a: PendingAttachment) => Promise<string>
  /** Which of the files `onOpen` takes: all of them unless said. */
  canOpen?: (a: PendingAttachment) => boolean
}) {
  // Why a file could not be opened, shown only while that file is still in the box.
  const [problem, setProblem] = useState<{ id: number; text: string } | null>(null)
  if (!props.attachments.length) return null
  const open = (a: PendingAttachment) => {
    setProblem(null)
    void props.onOpen!(a).then((why) => setProblem(why ? { id: a.id, text: `${a.name}: ${t(why)}` } : null))
  }
  return (
    <>
    <ul className="composer-attachments" aria-label={t('Attached files')}>
      {props.attachments.map((a) => {
        const warning = props.warning?.(a)
        const named = namedImage(a)
        const where = a.temporary ? t('This file will only be kept while the app is open.') : a.path
        const title = a.folder ? `${a.path}\n${t('Only its location is sent, not what is in it.')}` : named ? `${t('Sent as its path, not as the picture')}\n${where}` : where
        const face = a.preview ? <img src={a.preview} alt={a.name} /> : <>{a.folder && <FolderMark />}<span className="attachment-name">{a.name}</span></>
        return (
          <li key={a.id} className={(a.preview ? 'attachment thumb' : 'attachment pill') + (named ? ' named' : '') + (warning ? ' warn' : '')} title={warning ? `${warning}\n${title}` : title}>
            {props.onOpen && (props.canOpen?.(a) ?? true) ? (
              <button type="button" className="attachment-open" aria-label={t('Open {name}', { name: a.name })} onClick={() => open(a)}>{face}</button>
            ) : face}
            {named && <span className="attachment-named" aria-hidden="true">{t('Path')}</span>}
            <button type="button" className="attachment-remove" aria-label={t('Remove {name}', { name: a.name })} title={t('Remove {name}', { name: a.name })} onClick={() => props.onRemove(a.id)}>
              ×
            </button>
          </li>
        )
      })}
    </ul>
    {problem && props.attachments.some((a) => a.id === problem.id) && <div className="composer-note ask" role="status">{problem.text}</div>}
    </>
  )
}
