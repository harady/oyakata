// Putting a written file in place of the old one (written under another name, then renamed, so
// a crash never leaves half a file).
//
// On Windows the rename fails (EPERM, EACCES or EBUSY) while another program has the file open
// for a moment: a virus scanner, a backup, anything reading it. Left at that, the change stays
// unwritten until the next one, or is lost when there is no next one. So a busy file is tried
// again a few times, a little later each time. Only on a failure: nothing runs in the background.

import { rename, unlink } from 'node:fs/promises'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

/** Whether a failed rename is one a moment later may not meet. */
export function isBusy(err: unknown): boolean {
  return ['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException | null)?.code ?? '')
}

/** How many times a busy file is tried again: the waits add up to about 2.5 seconds. */
const TRIES = 7

/**
 * Renames `from` onto `to`, trying a busy file again while `stillWanted` (a newer write puts its
 * own file in place: then this one is dropped).
 */
export async function renameInTime(from: string, to: string, stillWanted: () => boolean = () => true, doRename: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      await doRename(from, to)
      return
    } catch (err) {
      if (!isBusy(err) || tries >= TRIES) throw err
      await new Promise((r) => setTimeout(r, 20 * 2 ** tries))
      if (!stillWanted()) return unlink(from).catch(() => {})
    }
  }
}

/** How many times a busy file is tried again while the caller waits: about 1 second in all. */
const SYNC_TRIES = 5

/** The waits of renameSyncInTime, which holds up its thread (kept short: only on a failure). */
const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * renameInTime for where the file has to be in place before going on (as the app quits, or a
 * small file written as it changes). Gives up after about a second, leaving `from` behind no
 * more than a plain rename would.
 */
export function renameSyncInTime(from: string, to: string, doRename: (from: string, to: string) => void = renameSync): void {
  for (let tries = 0; ; tries++) {
    try {
      doRename(from, to)
      return
    } catch (err) {
      if (!isBusy(err) || tries >= SYNC_TRIES) {
        try {
          unlinkSync(from)
        } catch {
          // Already gone.
        }
        throw err
      }
      pause(30 * 2 ** tries)
    }
  }
}

/**
 * Writes a small file so that a crash (or a full disk) never leaves half of it: the text goes to
 * a file of its own name first, and that one is put in place only when it is whole.
 */
export function writeFileInPlaceSync(file: string, text: string): void {
  const part = `${file}.tmp`
  try {
    writeFileSync(part, text, 'utf8')
  } catch (err) {
    try {
      unlinkSync(part)
    } catch {
      // Not there.
    }
    throw err
  }
  renameSyncInTime(part, file)
}

/**
 * What a JSON file holds: null when there is none. A file that is there but is not JSON (cut off
 * by a crash, empty, written over) is put aside as its name with `.unreadable` added, not left
 * for the next write to replace, so what was in it can still be got back by hand. A file that
 * could not be read at all (busy, no rights) is left where it is.
 */
export function readJsonKeepingUnreadable(file: string): unknown {
  if (!existsSync(file)) return null
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  try {
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    try {
      renameSync(file, `${file}.unreadable`)
    } catch {
      // Left as it is.
    }
    return null
  }
}
