// Private snapshots of files in a session's unsent composer. A sent copy has its own lifetime:
// terminals and queued turns can read its path after the composer has been cleared.

import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { writeWhole } from './fileInPlace.ts'
import { isImageFile } from '@oyakata/core'
import { DRAFT_ATTACHMENT_MAX_BYTES, type DraftAttachment, type PreparedDraftAttachment, type RefusedFolder } from '../shared/api'
import { pastedImageExtension } from './attachments'
import { isFullPath } from './pathChecks'
import { readBoundedFile } from './readBoundedFile'

const MAX_DRAFT = 64 * 1024 * 1024
const MAX_FILES = 32
const KEEP_MS = 7 * 24 * 60 * 60 * 1000
// `named-`: an image the agent is given by its path, not as a picture (one of the chat's, already in the conversation).
// `folder-`: a folder, of which only the path is kept, in FOLDER_PATH: what is in it is never copied.
const FILE_ID = /^(?:pasted-|named-|folder-)?[0-9a-f-]{36}$/
const TEMP_ID = /^(?:pasted-|named-|folder-)?[0-9a-f-]{36}\.tmp$/
const FOLDER_PATH = 'path.txt'
const SESSION_KEY = /^[0-9a-f]{64}$/

async function directories(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

async function savedFile(dir: string, id: string) {
  const file = (await readdir(join(dir, id), { withFileTypes: true }).catch(() => [])).find((entry) => entry.isFile())
  if (!file) return null
  const path = join(dir, id, file.name)
  const info = await stat(path).catch(() => null)
  return info && { id, path, name: file.name, image: isImageFile(file.name) && !id.startsWith('named-'), size: info.size, savedAt: info.mtimeMs }
}

/** The folder a draft names; null once it is not there, or cannot be reached. */
async function savedFolder(dir: string, id: string): Promise<string | null> {
  const path = await readFile(join(dir, id, FOLDER_PATH), 'utf8').catch(() => '')
  return isFullPath(path) && (await stat(path).then((found) => found.isDirectory(), () => false)) ? path : null
}

/** A drive's root has no name but its path. */
const folderName = (path: string): string => basename(path) || path

export class DraftAttachments {
  private pending: Promise<unknown> | null = null
  private prepared = new Map<string, { sessionId: string; path: string; folder: boolean }>()

  constructor(private readonly userData: string) {}

  flushing(): Promise<unknown> | null {
    return this.pending
  }

  // The capacity check, writes and removals see each other's results, even across windows.
  private run<T>(work: () => Promise<T>): Promise<T> {
    const next = (this.pending ?? Promise.resolve()).then(work)
    const settled = next.catch(() => {}).finally(() => {
      if (this.pending === settled) this.pending = null
    })
    this.pending = settled
    return next
  }

  private folder(sessionId: string, sent = false): string {
    const key = createHash('sha256').update(sessionId).digest('hex')
    return join(this.userData, sent ? 'sent-draft-attachments' : 'draft-attachments', key)
  }

  private async files(dir: string, now: number, wanted: (path: string) => boolean = () => false) {
    const files = []
    for (const id of await directories(dir)) {
      if (!FILE_ID.test(id) && !TEMP_ID.test(id)) continue
      const file = FILE_ID.test(id) ? await savedFile(dir, id) : null
      if (file && (now - file.savedAt < KEEP_MS || wanted(file.path))) files.push(file)
      else await rm(join(dir, id), { recursive: true, force: true }).catch(() => {})
    }
    return files.sort((a, b) => a.savedAt - b.savedAt)
  }

  list(sessionId: string): Promise<DraftAttachment[]> {
    return this.run(async () => {
      const dir = this.folder(sessionId)
      const files: DraftAttachment[] = []
      for (const { id, path, name, image, size } of await this.files(dir, Date.now())) {
        if (!id.startsWith('folder-')) {
          files.push({ id, path, name, image, size })
          continue
        }
        // One that is gone would send the agent to a place that is not there.
        const folder = await savedFolder(dir, id)
        if (folder) files.push({ id, path: folder, name: folderName(folder), image: false, size: 0, folder: true })
        else await rm(join(dir, id), { recursive: true, force: true }).catch(() => {})
      }
      return files
    })
  }

  /** `machine`: the other machine the session is on, by its name; a folder of this computer is not there. */
  add(sessionId: string, source: unknown, machine?: string): Promise<DraftAttachment | RefusedFolder | null> {
    return this.run(async () => {
      if (!source || typeof source !== 'object') return null
      const dir = this.folder(sessionId)
      const files = await this.files(dir, Date.now())
      const room = Math.min(DRAFT_ATTACHMENT_MAX_BYTES, MAX_DRAFT - files.reduce((total, file) => total + file.size, 0))
      if (files.length >= MAX_FILES) return null
      const { path, data, mime, named } = source as Record<string, unknown>
      let name: string
      let id: string = randomUUID()
      let content: Uint8Array
      let folder: string | undefined
      if (isFullPath(path)) {
        const info = await stat(path).catch(() => null)
        if (info?.isDirectory()) {
          if (machine) return { refused: 'folder' as const, name: folderName(path), machine }
          folder = path
        } else if (!info?.isFile() || info.size > room) return null
        const bytes = folder === undefined ? await readBoundedFile(path, room) : Buffer.from(folder)
        if (!bytes) return null
        name = folder === undefined ? basename(path) : FOLDER_PATH
        content = bytes
        if (folder !== undefined) id = 'folder-' + id
        else if (named === true) id = 'named-' + id
      } else {
        const extension = mime === 'text/plain' ? 'txt' : pastedImageExtension(mime)
        if (!extension || !(data instanceof Uint8Array) || !data.byteLength || data.byteLength > room) return null
        name = 'pasted.' + extension
        id = 'pasted-' + id
        content = data
      }
      const temporary = join(dir, id + '.tmp')
      await mkdir(temporary, { recursive: true, mode: 0o700 })
      try {
        await writeWhole(join(temporary, name), content, 0o600)
        await rename(temporary, join(dir, id))
      } finally {
        await rm(temporary, { recursive: true, force: true }).catch(() => {})
      }
      if (folder !== undefined) return { id, path: folder, name: folderName(folder), image: false, size: 0, folder: true as const }
      return { id, path: join(dir, id, name), name, image: isImageFile(name) && !id.startsWith('named-'), size: content.byteLength }
    }).catch(() => null)
  }

  remove(sessionId: string, ids?: readonly string[]): Promise<void> {
    return this.run(async () => {
      const dir = this.folder(sessionId)
      if (!ids) await rm(dir, { recursive: true, force: true })
      else for (const id of ids) {
        if (FILE_ID.test(id)) await rm(join(dir, id), { recursive: true, force: true })
      }
    })
  }

  /** A stable path for the agent to read, even when it takes the message later. */
  prepare(sessionId: string, id: string): Promise<PreparedDraftAttachment | null> {
    return this.run(async () => {
      if (!FILE_ID.test(id)) return null
      if (id.startsWith('folder-')) {
        const path = await savedFolder(this.folder(sessionId), id)
        return path === null ? null : { id, path }
      }
      const file = await savedFile(this.folder(sessionId), id)
      if (!file) return null
      const sendId = randomUUID()
      const pasted = id.startsWith('pasted-')
      const dir = pasted ? join(this.userData, 'attachments') : join(this.folder(sessionId, true), sendId)
      const path = join(dir, pasted ? 'pasted-' + sendId + extname(file.name) : file.name)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const temporary = join(dir, '.copy-' + sendId)
      try {
        await copyFile(file.path, temporary)
        await rename(temporary, path)
        this.prepared.set(sendId, { sessionId, path: pasted ? path : dir, folder: !pasted })
        return { id: sendId, path }
      } finally {
        await rm(temporary, { force: true }).catch(() => {})
      }
    }).catch(() => null)
  }

  finishSend(sessionId: string, ids: readonly string[], sent: boolean): Promise<void> {
    return this.run(async () => {
      for (const id of ids) {
        const attempt = this.prepared.get(id)
        if (attempt?.sessionId !== sessionId) continue
        this.prepared.delete(id)
        if (!sent) await rm(attempt.path, { recursive: attempt.folder, force: true }).catch(() => {})
      }
    })
  }

  /** Removes copies older than a week, but those still `wanted`. */
  prune(wanted: (path: string) => boolean = () => false): Promise<void> {
    return this.run(async () => {
      const now = Date.now()
      for (const name of ['draft-attachments', 'sent-draft-attachments']) {
        const root = join(this.userData, name)
        for (const key of await directories(root)) {
          if (!SESSION_KEY.test(key)) continue
          const dir = join(root, key)
          if (!(await this.files(dir, now, wanted)).length) await rm(dir, { recursive: true, force: true }).catch(() => {})
        }
      }
    })
  }
}
