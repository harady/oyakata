// Putting a written file in place of the old one (written under another name, flushed to the disk,
// then renamed, so a crash or a power cut never leaves half a file), with the one before kept
// beside it as `.bak`, read when the file itself turns out damaged.
//
// On Windows the rename fails (EPERM, EACCES or EBUSY) while another program has the file open
// for a moment: a virus scanner, a backup, anything reading it. Left at that, the change stays
// unwritten until the next one, or is lost when there is no next one. So a busy file is tried
// again a few times, a little later each time. Only on a failure: nothing runs in the background.

import { open, rename, unlink } from 'node:fs/promises'
import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { SavedFileProblem } from '@oyakata/core'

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

/** Writes a file and waits for the disk to have it: a rename can outlive data that was not flushed. */
export function writeWholeSync(file: string, content: string | Uint8Array, mode?: number): void {
  const fd = openSync(file, 'w', mode)
  try {
    writeFileSync(fd, content)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** As writeWholeSync, without holding up the thread. */
export async function writeWhole(file: string, content: string | Uint8Array, mode?: number): Promise<void> {
  const handle = await open(file, 'w', mode)
  try {
    await handle.writeFile(content)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

const backupOf = (file: string): string => `${file}.bak`

/**
 * Keeps the file as it is now as its backup, just before another is renamed onto it. A second name
 * for the same data where the file system has that (nothing is written), a copy otherwise.
 */
export function keepBackup(file: string): void {
  if (!existsSync(file)) return
  try {
    if (existsSync(backupOf(file))) unlinkSync(backupOf(file))
    linkSync(file, backupOf(file))
  } catch {
    try {
      copyFileSync(file, backupOf(file))
    } catch {
      // No backup this time; the write goes on.
    }
  }
}

/** Files that are there but could not be read in this run: never written over. */
const unread = new Set<string>()
const problems: SavedFileProblem[] = []

export function isUnread(file: string): boolean {
  return unread.has(file)
}

/** What went wrong with saved files since the app started, for the window to say. */
export function savedFileProblems(): SavedFileProblem[] {
  return [...problems]
}

function noteProblem(file: string, what: SavedFileProblem['what'], detail: string): void {
  problems.push({ name: basename(file), what })
  console.warn(`Oyakata: ${file} ${detail}`)
}

/**
 * Writes a small file so that a crash, a power cut or a full disk never leaves half of it: the text
 * goes to a file of its own name first, and that one is put in place only when it is whole.
 * `backup: false` for one that must not come back once something was taken out of it, or is only a
 * cache (which need not be flushed either).
 */
export function writeFileInPlaceSync(file: string, text: string, { backup = true, flush = true }: { backup?: boolean; flush?: boolean } = {}): void {
  if (unread.has(file)) throw new Error(`Not written over, as it could not be read: ${file}`)
  const part = `${file}.tmp`
  try {
    if (flush) writeWholeSync(part, text)
    else writeFileSync(part, text, 'utf8')
  } catch (err) {
    try {
      unlinkSync(part)
    } catch {
      // Not there.
    }
    throw err
  }
  if (backup) keepBackup(file)
  renameSyncInTime(part, file)
}

const parse = (text: string): { data: unknown } | null => {
  try {
    return { data: JSON.parse(text.replace(/^\uFEFF/, '')) }
  } catch {
    return null
  }
}

function readBackup(file: string): { text: string; data: unknown } | null {
  try {
    const text = readFileSync(backupOf(file), 'utf8')
    const read = parse(text)
    return read && { text, data: read.data }
  } catch {
    return null
  }
}

/** The text of a file, trying one that another program holds again for about a second. */
function readInTime(file: string): string {
  for (let tries = 0; ; tries++) {
    try {
      return readFileSync(file, 'utf8')
    } catch (err) {
      if (!isBusy(err) || tries >= SYNC_TRIES) throw err
      pause(30 * 2 ** tries)
    }
  }
}

/** A name for a damaged file that does not replace one put aside before. */
function asideName(file: string): string {
  const first = `${file}.unreadable`
  return existsSync(first) ? `${first}-${Date.now()}` : first
}

/**
 * What a JSON file holds: null when there is none. A file that is there but is not JSON (cut off
 * by a crash, empty, written over) is put aside as its name with `.unreadable` added, not left
 * for the next write to replace, so what was in it can still be got back by hand; its backup is
 * read in its place. A file that could not be read at all (held by another program, no rights) is
 * left where it is and not written over in this run; its backup stands in for it.
 */
export function readJsonKeepingUnreadable(file: string): unknown {
  if (!existsSync(file)) return null
  let text: string
  try {
    text = readInTime(file)
  } catch (err) {
    unread.add(file)
    noteProblem(file, 'held', `could not be read, and is not written over until the next start: ${String(err)}`)
    return readBackup(file)?.data ?? null
  }
  const read = parse(text)
  if (read) return read.data
  const kept = readBackup(file)
  const aside = asideName(file)
  try {
    renameSync(file, aside)
  } catch {
    unread.add(file)
    noteProblem(file, 'held', 'is damaged and could not be put aside; it is not written over until the next start')
    return kept?.data ?? null
  }
  if (!kept) {
    noteProblem(file, 'lost', `was damaged, and is kept as ${aside}`)
    return null
  }
  noteProblem(file, 'restored', `was damaged: the copy before it is used, and the damaged one is kept as ${aside}`)
  try {
    // In place at once: nothing may be written before the next start, which must find it.
    writeFileInPlaceSync(file, kept.text, { backup: false })
  } catch {
    // The next save writes it.
  }
  return kept.data
}
