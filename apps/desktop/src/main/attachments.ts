// Images pasted into the chat's message box. A dropped file already has a
// path, which goes to the agent as it is; a pasted image (a screenshot on the
// clipboard, an image dragged out of a web page) has none, so it is saved
// here first. The agent then reads it from this path. Old ones are removed.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
export function pastedImageExtension(mime: unknown): string | undefined {
  return typeof mime === 'string' && Object.hasOwn(TYPES, mime) ? TYPES[mime] : undefined
}

/** Larger images are refused; agents shrink big ones anyway. */
const MAX_BYTES = 20 * 1024 * 1024
/** Saved images are kept this long, so a conversation can still be continued with them. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000

function folder(userData: string): string {
  return join(userData, 'attachments')
}

/** Saves a pasted image and returns its path, or null when it is not an image this accepts. */
export function saveAttachment(userData: string, data: unknown, mime: unknown): string | null {
  const ext = pastedImageExtension(mime)
  if (!ext || !(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > MAX_BYTES) return null
  const dir = folder(userData)
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(dir, `pasted-${stamp}-${randomBytes(3).toString('hex')}.${ext}`)
  try {
    writeFileSync(file, data)
  } catch (err) {
    // Half an image is not left behind (a full disk).
    rmSync(file, { force: true })
    throw err
  }
  return file
}

/**
 * Saves a file a phone sent, beside the pasted images, and returns its path. The name is the phone's, made
 * safe by the caller, behind a stamp and a random part, so it names nothing that is there and writes over
 * nothing (an existing file makes it fail). Null when it is empty or too big.
 */
export function saveFileAttachment(userData: string, data: unknown, safeName: string, largest = MAX_BYTES): string | null {
  if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > largest) return null
  const dir = folder(userData)
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(dir, `phone-${stamp}-${randomBytes(3).toString('hex')}-${safeName}`)
  try {
    writeFileSync(file, data, { flag: 'wx' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(file, { force: true })
    return null
  }
  return file
}

/** Removes saved attachments older than a week, but those still `wanted`. Called once at start. */
export function cleanAttachments(userData: string, wanted: (path: string) => boolean, now = Date.now()): void {
  const dir = folder(userData)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    const file = join(dir, name)
    try {
      if (now - statSync(file).mtimeMs > KEEP_MS && !wanted(file)) rmSync(file, { force: true })
    } catch {
      // A file in use or already gone is left for next time.
    }
  }
}
