// Deletes a folder of the app's own, at once (as it quits, there is no later).
//
// Not with Node's `rmSync`: as Electron 45 builds it for Windows, it goes through a junction and
// deletes what is in the folder it leads to, and stops at a read-only file (electron/electron#56323).
// Where there is time, `rm` of `node:fs/promises` does neither.

import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/** Windows says so while a program still has a file of it open. */
const IN_USE = new Set(['EBUSY', 'ENOTEMPTY', 'EPERM', 'EMFILE', 'ENFILE'])
const WAIT_MS = 100

/** Deletes a file or folder with all in it, if it is there: of a link, the link alone. Tried again `retries` times while in use. */
export function removeFolderSync(path: string, retries = 0): void {
  for (let tried = 0; ; tried++) {
    try {
      return remove(path)
    } catch (e) {
      if (tried >= retries || !IN_USE.has((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, (tried + 1) * WAIT_MS)
    }
  }
}

function remove(path: string): void {
  const found = lstatSync(path, { throwIfNoEntry: false })
  // Nothing there, or a junction that leads nowhere: Windows finds nothing at it, yet lists it.
  if (!found) return ifThere(() => rmdirSync(path))
  if (!found.isDirectory()) return ifThere(() => unlinkSync(path))
  for (const name of ifThere(() => readdirSync(path)) ?? []) remove(join(path, name))
  ifThere(() => rmdirSync(path))
}

/** Gone meanwhile is as good. */
function ifThere<T>(act: () => T): T | undefined {
  try {
    return act()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}
