// Files a person gives an agent on another machine (attached to a message, dropped on its
// terminal). The agent cannot read a path of this computer, so each file is sent there as the
// message goes, and the agent is given the path it has there.

import { statSync } from 'node:fs'
import { basename } from 'node:path'
import type { ChatAttachment } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES, type FilesThere } from '../shared/api.ts'

/** Linux takes a name of 255 bytes, and `.part` is put after it while it is sent. */
const NAME_BYTES = 200

/**
 * The name a file gets there: its own, with what a shell or an agent would read as more than a name
 * (spaces, quotes) made `-`, and no longer than Linux takes. Letters of any script stay.
 */
export function farFileName(path: string): string {
  const name = basename(path).normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-').replace(/^[-.]+/, '') || 'file'
  const end = /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? ''
  let stem = [...name.slice(0, name.length - end.length)]
  while (Buffer.byteLength(stem.join('')) + end.length > NAME_BYTES) stem = stem.slice(0, -1)
  return stem.join('') + end
}

/**
 * The same attachments with the paths they have there. `asPicture`: an image that goes in the message
 * itself, whole, and so needs no file there. `pictureAtPath`: the agent opens a picture there from
 * its path; otherwise one sent there is named as any file is, and not looked for at that path here.
 * Nothing is sent when one of them cannot be.
 */
export async function filesThere(attachments: readonly ChatAttachment[], asPicture: (path: string, bytes: number) => boolean, put: (path: string, name: string, bytes: number) => Promise<string>, pictureAtPath: boolean): Promise<FilesThere> {
  const looked: { a: ChatAttachment; bytes: number; stays: boolean }[] = []
  for (const a of attachments) {
    const name = basename(a.path)
    try {
      const info = statSync(a.path)
      if (info.isDirectory()) return { ok: false, problem: 'folder', name }
      if (!info.isFile()) return { ok: false, problem: 'gone', name }
      const stays = a.image && asPicture(a.path, info.size)
      if (!stays && info.size > FAR_FILE_MAX_BYTES) return { ok: false, problem: 'large', name }
      looked.push({ a, bytes: info.size, stays })
    } catch {
      return { ok: false, problem: 'gone', name }
    }
  }
  const there: ChatAttachment[] = []
  for (const { a, bytes, stays } of looked) {
    try {
      there.push(stays ? a : { path: await put(a.path, farFileName(a.path), bytes), image: a.image && pictureAtPath })
    } catch (err) {
      console.warn(`A file could not be sent to another machine: ${err instanceof Error ? err.message : String(err)}`)
      return { ok: false, problem: 'send', name: basename(a.path) }
    }
  }
  return { ok: true, attachments: there }
}
