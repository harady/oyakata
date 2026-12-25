// What the installer of an update needs to do its work, looked at before the app closes for it: the
// downloaded file, whole, and the space on the disk. Once the app has closed there is nobody left to
// say that something is wrong: the installer runs unseen, and the app is not opened again.

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat, statfs } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'

const MB = 1024 * 1024
/** Kept free besides what is counted: the newer version may be larger, and other programs write meanwhile. */
export const ROOM_TO_SPARE = 200 * MB

/** Whether the file is there and is the one that was announced (by its SHA-512, in base64, as the update's listing gives it). */
export async function isWhole(file: string, sha512: string): Promise<boolean> {
  const hash = createHash('sha512')
  try {
    for await (const part of createReadStream(file, { highWaterMark: MB })) hash.update(part as Buffer)
  } catch {
    return false
  }
  return hash.digest('base64') === sha512
}

/** A folder an update writes to, and how much it writes there at once. */
export interface Room { folder: string; bytes: number }

/**
 * What installing takes for a while. On Windows the version before is moved to the temporary folder and
 * removed; then the installer unpacks the app there and copies it into place. So the app is on the disk
 * once more than before, besides the installer's own archive (measured: 459 MB at most, for an app of
 * 362 MB and an installer of 117 MB). An AppImage is moved to
 * where the one before was, which takes room only on another disk. A Linux package is the package
 * manager's to check.
 */
export function roomFor(system: { platform: NodeJS.Platform; app: string; temp: string; appImage?: string }, sizes: { download: number; installed: number }, sameDisk: boolean): Room[] {
  if (system.platform === 'win32') {
    const temporary = { folder: system.temp, bytes: sizes.download + sizes.installed + ROOM_TO_SPARE }
    return sameDisk ? [temporary] : [temporary, { folder: system.app, bytes: ROOM_TO_SPARE }]
  }
  if (system.platform === 'linux' && system.appImage && !sameDisk) return [{ folder: dirname(system.appImage), bytes: sizes.download + ROOM_TO_SPARE }]
  return []
}

async function sizeOfFolder(folder: string): Promise<number> {
  let bytes = 0
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) bytes += (await stat(join(entry.parentPath, entry.name))).size
  }
  return bytes
}

/** What is missing to install the file. `drive` (as D:) is told when two drives are written to: which one is short. */
export interface Missing { bytes: number; drive?: string }

/** How many bytes are missing on a disk to install the file; 0 when there is room, or when it cannot be told. */
export async function missingRoom(file: string, system: { platform: NodeJS.Platform; app: string; temp: string; appImage?: string }): Promise<Missing> {
  try {
    const windows = system.platform === 'win32'
    if (!windows && !system.appImage) return { bytes: 0 }
    const [from, to] = windows ? [system.temp, system.app] : [dirname(file), dirname(system.appImage!)]
    const sameDisk = (await stat(from)).dev === (await stat(to)).dev
    const sizes = { download: (await stat(file)).size, installed: windows ? await sizeOfFolder(system.app) : 0 }
    const driveOf = (path: string) => win32.parse(path).root.replace(/\\$/, '').toUpperCase()
    const drives = windows && driveOf(system.temp) !== driveOf(system.app)
    let missing: Missing = { bytes: 0 }
    for (const { folder, bytes } of roomFor(system, sizes, sameDisk)) {
      const disk = await statfs(folder)
      const short = bytes - disk.bavail * disk.bsize
      if (short > missing.bytes) missing = { bytes: short, ...(drives && { drive: driveOf(folder) }) }
    }
    return missing
  } catch {
    return { bytes: 0 }
  }
}
