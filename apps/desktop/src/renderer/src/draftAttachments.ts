import { useEffect, useSyncExternalStore } from 'react'
import { isImageFile, type ChatAttachment } from '@oyakata/core'
import { DRAFT_ATTACHMENT_MAX_BYTES, type DraftAttachment, type DraftAttachmentSource, type RefusedFolder } from '../../shared/api'
import { folderAttachment, pickedAttachment, type PendingAttachment } from './attachments'
import { PASTED_IMAGE_TYPES } from './files'
import { noteGone } from './filesThere'

interface Snapshot {
  files: PendingAttachment[]
  loading: boolean
  error: boolean
  /** A pasted file was left out for being over DRAFT_ATTACHMENT_MAX_BYTES. */
  tooLarge: boolean
  /** A folder was left out, as the session is on another machine. */
  refusedFolder?: RefusedFolder
}

/** A file to add: how to get what is saved of it (`too-large` for a pasted one over the limit), and its size when known. */
interface Addition {
  source: () => Promise<DraftAttachmentSource | 'too-large' | null>
  size?: number
  /** An image the agent gets by its path (see addNamedImages). */
  named?: boolean
  /** One of a message put back (see addSentPaths). */
  sent?: boolean
}

/** Whether a file or folder of this computer is no longer there. One on another computer's share is not looked at. */
async function isGone(path: string): Promise<boolean> {
  if (/^[\\/]{2}/.test(path)) return false
  return !(await window.oyakata.fileExists(path)) && !(await window.oyakata.isFolder(path))
}

const empty: Snapshot = { files: [], loading: false, error: false, tooLarge: false }

class AttachmentDraft {
  private state = empty
  private listeners = new Set<() => void>()
  private changes = 0
  private reading = 0
  private ready: Promise<void> | null = null
  private additions = Promise.resolve()
  private closed = false

  constructor(private readonly sessionId: string) {}

  snapshot = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private update(change: Partial<Snapshot>): void {
    if (this.closed) return
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }

  start(): Promise<void> {
    return this.ready ??= this.reload()
  }

  async reload(): Promise<void> {
    const change = ++this.changes
    this.beginReading()
    try {
      const records = await window.oyakata.draftAttachments(this.sessionId)
      const previous = this.state.files
      const files = await Promise.all(records.map((record) =>
        previous.find((file) => file.draft?.id === record.id) ?? this.pending(record)))
      if (change === this.changes) {
        this.update({ files: [...files, ...this.state.files.filter((file) => file.temporary)] })
      }
    } catch {
      this.update({ error: true })
    } finally {
      this.endReading()
    }
  }

  private beginReading(): void {
    if (++this.reading === 1) this.update({ loading: true })
  }

  private endReading(): void {
    if (--this.reading === 0) this.update({ loading: false })
  }

  private async pending(record: DraftAttachment, path = record.path): Promise<PendingAttachment> {
    if (record.folder) return folderAttachment(record.path, record.name, { id: record.id, path: record.path })
    const file = await pickedAttachment(path)
    return { ...file, name: record.name, image: record.image, draft: { id: record.id, path: record.path }, size: record.size }
  }

  private addSources(additions: readonly Addition[]): void {
    // What was left out before is no longer said; what is while others are still read, stays said.
    if (!this.reading) this.update({ error: false, tooLarge: false, refusedFolder: undefined })
    this.beginReading()
    this.additions = this.additions.then(async () => {
      await this.start()
      for (const { source: getSource, size, named, sent } of additions) {
        if (this.closed) break
        const source = await getSource()
        if (source === 'too-large') {
          this.update({ tooLarge: true })
          continue
        }
        if (!source) {
          this.update({ error: true })
          continue
        }
        const path = 'path' in source ? source.path : undefined
        if (path && this.state.files.some((file) => file.path === path)) continue
        const record = await window.oyakata.addDraftAttachment(this.sessionId, source)
        if (record && 'refused' in record) {
          this.update({ refusedFolder: record })
          continue
        }
        if (sent && !record && path && (await isGone(path))) {
          this.update({ error: true })
          continue
        }
        const file = record ? await this.pending(record, path) : path ? { ...await pickedAttachment(path), temporary: true, size, ...(named ? { image: false } : {}) } : null
        if (file) {
          const files = this.state.files.filter((existing) => !record || existing.draft?.id !== record.id)
          this.update({ files: [...files, file] })
        } else this.update({ error: true })
      }
      if (!this.closed) await this.reload()
    }).catch(() => this.update({ error: true })).finally(() => this.endReading())
  }

  addFiles = (files: readonly File[]) => this.addSources(files.map((file) => ({
    size: file.size,
    source: async () => {
      const path = window.oyakata.pathForFile(file)
      if (path) return { path }
      if (file.type !== 'text/plain' && !PASTED_IMAGE_TYPES.has(file.type)) return null
      if (file.size > DRAFT_ATTACHMENT_MAX_BYTES) return 'too-large'
      return { data: new Uint8Array(await file.arrayBuffer()), mime: file.type }
    },
  })))

  addPaths = (paths: readonly string[]) => this.addSources(paths.map((path) => ({ source: async () => ({ path }) })))

  /** The files of a message put back: one that is gone since is said, not shown as attached. */
  addSentPaths = (paths: readonly string[]) => this.addSources(paths.map((path) => ({ sent: true, source: async () => ({ path }) })))

  /** The files of a message taken out of the queue: an image given by its path stays so. */
  addAttachments = (files: readonly ChatAttachment[]) => this.addSources(files.map(({ path, image }) => {
    const named = !image && isImageFile(path)
    return { named, source: async () => ({ path, named }) }
  }))

  /**
   * Images of the chat (dragged from a conversation): each is named in the message by its path
   * for the agent to open when it needs to, not sent as a picture again.
   */
  addNamedImages = (paths: readonly string[]) => this.addSources(paths.map((path) => ({ named: true, source: async () => ({ path, named: true }) })))

  remove = (id: number) => this.discard(this.state.files.filter((file) => file.id === id))

  discard = (files: readonly PendingAttachment[]): void => {
    if (!files.length) return
    const ids = new Set(files.map((file) => file.id))
    const saved = files.flatMap((file) => file.draft ? [file.draft.id] : [])
    ++this.changes
    this.update({ files: this.state.files.filter((file) => !ids.has(file.id) && (!file.draft || !saved.includes(file.draft.id))), error: false, tooLarge: false, refusedFolder: undefined })
    if (!saved.length) return
    void window.oyakata.removeDraftAttachments(this.sessionId, saved).catch(() => false).then((removed) => {
      if (this.closed) return
      void this.reload().then(() => {
        if (!removed) this.update({ error: true })
      })
    })
  }

  close(): void {
    this.closed = true
  }
}

// A file being saved belongs to the session during tab switches, with or without a mounted chat.
const drafts = new Map<string, AttachmentDraft>()
let watching = false
const noSubscription = () => () => {}
const noSnapshot = () => empty

function attachmentDraft(sessionId: string): AttachmentDraft {
  let draft = drafts.get(sessionId)
  if (!draft) {
    draft = new AttachmentDraft(sessionId)
    drafts.set(sessionId, draft)
  }
  return draft
}

function watchDraftAttachments(): void {
  if (watching) return
  watching = true
  window.oyakata.onDraftAttachmentsChanged((id, closed) => {
    const opened = drafts.get(id)
    if (closed) {
      opened?.close()
      drafts.delete(id)
    } else if (opened) void opened.reload()
  })
}

/** Files put into a session's box while no chat of it may be on the page. */
export function attachDraftFiles(sessionId: string, files: readonly ChatAttachment[]): void {
  watchDraftAttachments()
  attachmentDraft(sessionId).addAttachments(files)
}

/** Attach a drop even when the target chat has yet to mount. */
export function attachDroppedFiles(sessionId: string, files: readonly File[]): void {
  watchDraftAttachments()
  attachmentDraft(sessionId).addFiles(files)
}

export function useSessionAttachments(sessionId: string, desktop: boolean) {
  const draft = desktop ? attachmentDraft(sessionId) : undefined
  useEffect(() => {
    if (!draft) return
    watchDraftAttachments()
    void draft.start()
  }, [draft])
  const state = useSyncExternalStore(draft?.subscribe ?? noSubscription, draft?.snapshot ?? noSnapshot)
  return {
    attachments: state.files,
    loading: state.loading,
    error: state.error,
    tooLarge: state.tooLarge,
    refusedFolder: state.refusedFolder,
    addFiles: draft?.addFiles ?? (() => {}),
    addPaths: draft?.addPaths ?? (() => {}),
    addNamedImages: draft?.addNamedImages ?? (() => {}),
    addSentPaths: draft?.addSentPaths ?? (() => {}),
    addAttachments: draft?.addAttachments ?? (() => {}),
    remove: draft?.remove ?? (() => {}),
    discard: draft?.discard ?? (() => {}),
  }
}

export function draftFiles(sessionId: string): Snapshot {
  return drafts.get(sessionId)?.snapshot() ?? empty
}

export async function sendWithAttachments(
  sessionId: string,
  files: readonly PendingAttachment[],
  send: (attachments: readonly ChatAttachment[]) => boolean | Promise<boolean>,
): Promise<boolean> {
  const copies: string[] = []
  const attachments: ChatAttachment[] = []
  let sent = false
  try {
    for (const file of files) {
      // Keep a picked file's original path while it exists. Pasted and restored files, or ones
      // that moved after being picked, need a copy the agent can read after the draft is cleared.
      let path = file.path
      if (file.draft && (file.draft.path === path || !(await window.oyakata.fileExists(path)))) {
        const copy = await window.oyakata.prepareDraftAttachment(sessionId, file.draft.id)
        if (!copy) {
          if (file.folder) noteGone(sessionId, file.name)
          return false
        }
        copies.push(copy.id)
        path = copy.path
      }
      attachments.push({ path, image: file.image })
    }
    sent = await send(attachments)
    return sent
  } finally {
    if (copies.length) await window.oyakata.finishDraftSend(sessionId, copies, sent).catch(() => {})
  }
}
