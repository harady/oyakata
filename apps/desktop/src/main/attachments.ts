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
  writeFileSync(file, data)
  return file
}

/** Removes saved attachments older than a week. Called once at start. */
export function cleanAttachments(userData: string, now = Date.now()): void {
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
      if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true })
    } catch {
      // A file in use or already gone is left for next time.
    }
  }
}
