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
  const preview = found.image && file.size <= PREVIEW_MAX_BYTES ? await readDataUrl(file) : undefined
  return { ...found, id: nextAttachmentId++, preview, size: file.size }
}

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
export function useAttachments(initial: readonly PendingAttachment[] = []) {
  const [attachments, setAttachments] = useState<PendingAttachment[]>(() => [...initial])
  // Files still being read (a pasted image is saved first): what is sent waits for them.
  const [reading, setReading] = useState(0)
  // A file already in the box is not added twice.
  const add = (adding: Promise<readonly (PendingAttachment | null)[]>) => {
    setReading((n) => n + 1)
    void adding
      .then((added) => {
        const found = added.filter((a): a is PendingAttachment => a !== null)
        if (found.length) setAttachments((now) => [...now, ...found.filter((a) => !now.some((n) => n.path === a.path))])
      })
      .finally(() => setReading((n) => n - 1))
  }
  return {
    attachments,
    /** True while dropped or pasted files are still being read; send once it turns false. */
    loading: reading > 0,
    addFiles: (files: readonly File[]) => add(Promise.all(files.map(pendingAttachment))),
    remove: (id: number) => setAttachments((now) => now.filter((a) => a.id !== id)),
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
 * Dropping files on an area: whether something is being dragged over it, and the handlers
 * to put on it. Only files count; dragged text is left to the box.
 */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true) {
  const [dropping, setDropping] = useState(false)
  const hasFiles = (e: DragEvent<HTMLElement>) => enabled && e.dataTransfer.types.includes('Files')
  return {
    dropping,
    handlers: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(false)
        onFiles(Array.from(e.dataTransfer.files))
      },
    },
  }
}

/**
 * The files waiting in a message box: a small picture for an image, the name otherwise, and × to take
 * one out. `warning` gives why a file will not reach the agent as it is, shown on it.
 */
export function AttachmentList(props: { attachments: readonly PendingAttachment[]; onRemove: (id: number) => void; warning?: (a: PendingAttachment) => string | undefined }) {
  if (!props.attachments.length) return null
  return (
    <ul className="composer-attachments" aria-label={t('Attached files')}>
      {props.attachments.map((a) => {
        const warning = props.warning?.(a)
        const title = a.temporary ? t('This file will only be kept while the app is open.') : a.path
        return (
          <li key={a.id} className={(a.preview ? 'attachment thumb' : 'attachment pill') + (warning ? ' warn' : '')} title={warning ? `${warning}\n${title}` : title}>
            {a.preview ? <img src={a.preview} alt={a.name} /> : <span className="attachment-name">{a.name}</span>}
            <button type="button" className="attachment-remove" aria-label={t('Remove {name}', { name: a.name })} title={t('Remove {name}', { name: a.name })} onClick={() => props.onRemove(a.id)}>
              ×
            </button>
          </li>
        )
      })}
    </ul>
  )
}
