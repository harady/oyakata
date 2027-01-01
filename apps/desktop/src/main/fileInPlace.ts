// Putting a written file in place of the old one (written under another name, flushed to the disk,
// then renamed, so a crash or a power cut never leaves half a file), with the one before kept
// beside it as `.bak`, read when the file itself turns out damaged.
//
// On Windows the rename fails (EPERM, EACCES or EBUSY) while another program has the file open
// for a moment: a virus scanner, a backup, anything reading it. Left at that, the change stays
// unwritten until the next one, or is lost when there is no next one. So a busy file is tried
// again a few times, a little later each time. Only on a failure: nothing runs in the background.
//
// A full disk fails the write and leaves the file as it was. What could not be written is kept and
// tried again a little later, for as long as something waits, and the window says so meanwhile.

import { randomUUID } from 'node:crypto'
import { access, chmod, chown, constants, copyFile, link, open, readFile, rename, stat, unlink, type FileHandle } from 'node:fs/promises'
import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { SavedFileProblem } from '@oyakata/core'

/** Whether a failed rename is one a moment later may not meet. */
export function isBusy(err: unknown): boolean {
  return ['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException | null)?.code ?? '')
}

/** Whether a failed write found no room on the disk (or in the person's share of it). */
export function isDiskFull(err: unknown): boolean {
  return ['ENOSPC', 'EDQUOT'].includes((err as NodeJS.ErrnoException | null)?.code ?? '')
}

/** How often what found the disk full is tried again. */
const ROOM_LOOK_MS = 5000
/** The files waiting for room, each with how it is written again. */
const waiting = new Map<string, () => void>()
const roomListeners = new Set<(full: boolean) => void>()
let roomTimer: ReturnType<typeof setInterval> | undefined

/** Whether something the app keeps is waiting for room on the disk. */
export function diskIsFull(): boolean {
  return waiting.size > 0
}

/** Tells `listener` when something first waits for room, and when nothing does any more. */
export function onDiskFull(listener: (full: boolean) => void): () => void {
  roomListeners.add(listener)
  return () => roomListeners.delete(listener)
}

/** `file` found the disk full: `again` is called until the file is written (see writeDone). */
export function writeWaits(file: string, again: () => void): void {
  const first = waiting.size === 0
  waiting.set(file, again)
  if (!first) return
  roomTimer = setInterval(tryWaiting, ROOM_LOOK_MS)
  roomTimer.unref?.()
  for (const listener of roomListeners) listener(true)
}

/** `file` was written, or is not to be any more. */
export function writeDone(file: string): void {
  if (!waiting.delete(file) || waiting.size) return
  clearInterval(roomTimer)
  for (const listener of roomListeners) listener(false)
}

/** Tries what waits for room once more. */
export function tryWaiting(): void {
  for (const [file, again] of [...waiting]) {
    try {
      again()
    } catch (err) {
      // Still no room: it waits on. Any other failure will not be mended by waiting.
      if (!isDiskFull(err)) writeDone(file)
    }
  }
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
  counted(to, () => renameTrying(from, to, doRename))
}

function renameTrying(from: string, to: string, doRename: (from: string, to: string) => void): void {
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

/** How long the thread waited for files here, and for which the longest. */
export interface FileWaits { ms: number; longest: string; longestMs: number }

let fileWaits: FileWaits | null = null

/** What the thread waited for since this was last asked; null for nothing. */
export function takeFileWaits(): FileWaits | null {
  const waits = fileWaits
  fileWaits = null
  return waits
}

/** Does `work` on a file, counting how long it holds up the thread. */
function counted<T>(file: string, work: () => T): T {
  const from = performance.now()
  try {
    return work()
  } finally {
    const ms = performance.now() - from
    fileWaits ??= { ms: 0, longest: '', longestMs: -1 }
    fileWaits.ms += ms
    if (ms > fileWaits.longestMs) {
      fileWaits.longest = basename(file).replace(/(\.\d+)?\.tmp$/, '')
      fileWaits.longestMs = ms
    }
  }
}

/** Writes a file and waits for the disk to have it: a rename can outlive data that was not flushed. */
export function writeWholeSync(file: string, content: string | Uint8Array, mode?: number): void {
  counted(file, () => {
    const fd = openSync(file, 'w', mode)
    try {
      writeFileSync(fd, content)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  })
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

type Write = (handle: FileHandle, data: Uint8Array, position: number) => Promise<number>

const writeSome: Write = async (handle, data, position) => (await handle.write(data, 0, data.length, position)).bytesWritten

/** What a file open now holds, up to `length` bytes. */
async function readStart(handle: FileHandle, length: number): Promise<Uint8Array> {
  const read = Buffer.alloc(length)
  let got = 0
  while (got < length) {
    const { bytesRead } = await handle.read(read, got, length - got, got)
    if (!bytesRead) break
    got += bytesRead
  }
  return read.subarray(0, got)
}

const same = (one: Uint8Array, other: Uint8Array): boolean => Buffer.compare(one, other) === 0

/** Only our write, with any old tail still in place. Read one extra byte to detect an append. */
async function stillOurWrite(handle: FileHandle, before: Uint8Array, written: Uint8Array): Promise<boolean> {
  const whole = Buffer.concat([written, before.subarray(written.length)])
  return same(await readStart(handle, whole.length + 1), whole)
}

/**
 * Writes over a file where it is, for one that is the person's own (its rights and its other names
 * stay), only when it still holds `expected` (null: whatever it holds). Unlike a plain write, which
 * empties the file first, a full disk leaves it as it was: what was there is put back, which takes
 * no more room than it had.
 *
 * Another program may write the file at any moment, and no system call compares and writes in one.
 * So the file is compared right before it is written, and written in one go: that moment is all
 * that is left for the two to meet. A file that is not this save's afterwards is the other
 * program's: it is left as it is, and the save says 'changed'. So it does when what is at the path
 * by then is not what was written: the file was moved away meanwhile.
 */
export async function writeOver(file: string, data: Uint8Array, expected: Uint8Array | null, write: Write = writeSome): Promise<'written' | 'changed'> {
  const handle = await open(file, 'r+')
  const size = async (): Promise<number> => (await handle.stat()).size
  try {
    const before = await readStart(handle, await size())
    if (expected && !same(before, expected)) return 'changed'
    let at = 0
    try {
      while (at < data.length) {
        // A short write left more to do. Do not write through a concurrent change.
        if (at && !(await stillOurWrite(handle, before, data.subarray(0, at)))) {
          await putBack(handle, before, data.subarray(0, at)).catch(() => {})
          return 'changed'
        }
        at += await write(handle, data.subarray(at), at)
      }
    } catch (err) {
      await putBack(handle, before, data.subarray(0, at)).catch(() => {})
      throw err
    }
    // What is longer than the new text is cut, right after a look at the whole of it: what another
    // program wrote by then is not. Never made longer, which would fill it out with zeros.
    if (!(await stillOurWrite(handle, before, data))) return 'changed'
    if (before.length > data.length) await handle.truncate(data.length)
    // A look that fails for another reason, such as a scanner holding the file, says nothing of it.
    return await readFile(file).then((now) => (same(now, data) ? 'written' : 'changed'), (err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? 'changed' : 'written'))
  } finally {
    await handle.close()
  }
}

/** Puts back what a file held before a write that stopped after `written`, unless another program wrote it since. */
async function putBack(handle: FileHandle, before: Uint8Array, written: Uint8Array): Promise<void> {
  if (!written.length) return
  // An append need not stop us from restoring the old prefix. Never move the append itself.
  const now = Buffer.concat([written, before.subarray(written.length)])
  if (!same(await readStart(handle, now.length), now)) return
  const over = before.subarray(0, written.length)
  for (let at = 0; at < over.length; ) at += await writeSome(handle, over.subarray(at), at)
  // Only undo growth caused by this save. An append during the restore must survive too.
  if (written.length > before.length && (await handle.stat()).size === written.length) await handle.truncate(before.length)
}

/** Thrown out of a rename that is not to be done after all. */
const CHANGED = Symbol('changed')

/**
 * As writeOver, for a save that may be stopped at any point, as on another machine whose connection
 * is lost: the text is written under another name beside the file and put in its place whole, right
 * after one more look at what is there. The new file gets the rights of the old one. Where that would
 * take something from the file (it has other names, or is someone else's) or the folder takes no
 * new file, it is written over where it is.
 */
export async function replaceFile(file: string, data: Uint8Array, expected: Uint8Array | null, doRename: (from: string, to: string) => Promise<void> = rename): Promise<'written' | 'changed'> {
  const found = await stat(file)
  // A rename would replace even a file that may not be written.
  await access(file, constants.W_OK)
  if (found.nlink > 1 || (process.getuid && found.uid !== process.getuid())) return writeOver(file, data, expected)
  const asExpected = async (): Promise<boolean> => !expected || same(await readFile(file), expected)
  if (!(await asExpected())) return 'changed'
  const part = join(dirname(file), `.${basename(file).slice(0, 40)}.${randomUUID().slice(0, 8)}.oyakata-part`)
  try {
    try {
      await writeWhole(part, data, 0o600)
      if (process.getuid && (await stat(part)).gid !== found.gid) await chown(part, found.uid, found.gid)
      await chmod(part, found.mode & 0o7777)
    } catch (err) {
      if (isDiskFull(err)) throw err
      await unlink(part).catch(() => {})
      return await writeOver(file, data, expected)
    }
    await renameInTime(part, file, undefined, async (from, to) => {
      if (!(await asExpected())) throw CHANGED
      await doRename(from, to)
    })
    return 'written'
  } catch (err) {
    await unlink(part).catch(() => {})
    if (err === CHANGED) return 'changed'
    // Another program has it open, on Windows: it may be written all the same, only not replaced.
    if (isBusy(err)) return writeOver(file, data, expected)
    throw err
  }
}

export const backupOf = (file: string): string => `${file}.bak`

/** The damaged file was put aside, but still occupies its original name. Keep the good backup. */
const damaged = new Set<string>()

/** Only a successful replacement makes the file safe to back up again. */
export function fileReplaced(file: string): void {
  damaged.delete(file)
  writeDone(file)
}

/**
 * Keeps the file as it is now as its backup, just before another is renamed onto it. A second name
 * for the same data where the file system has that (nothing is written), a copy otherwise.
 */
export function keepBackup(file: string): void {
  if (!damaged.has(file)) counted(file, () => linkBackup(file))
}

function linkBackup(file: string): void {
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

/**
 * As keepBackup, without holding up the thread, made as `part` for the caller to
 * put in place, so the backup there is stays until another is whole. False when there is nothing to keep
 * (no file), or no way to.
 */
export async function prepareBackup(file: string, part: string, doLink: (from: string, to: string) => Promise<void> = link): Promise<boolean> {
  if (damaged.has(file)) return false
  // Left by a run that was cut off.
  await unlink(part).catch(() => {})
  try {
    await doLink(file, part)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
  }
  // No second names on this disk.
  return copyFile(file, part).then(() => true, () => false)
}

/** Files that are there but could not be read in this run: never written over. */
const unread = new Set<string>()
const problems: SavedFileProblem[] = []

export function isUnread(file: string): boolean {
  return unread.has(file)
}

/** Files that were there and could not be read as they were last saved, though the copy before may have stood in. */
const notAsSaved = new Set<string>()

export function readAsSaved(file: string): boolean {
  return !notAsSaved.has(file)
}

/** What went wrong with saved files since the app started, for the window to say. */
export function savedFileProblems(): SavedFileProblem[] {
  return [...problems]
}

function noteProblem(file: string, what: SavedFileProblem['what'], detail: string): void {
  notAsSaved.add(file)
  problems.push({ name: basename(file), what })
  console.warn(`Oyakata: ${file} ${detail}`)
}

/**
 * Writes a small file so that a crash, a power cut or a full disk never leaves half of it: the text
 * goes to a file of its own name first, and that one is put in place only when it is whole.
 * `backup: false` for one that must not come back once something was taken out of it, or is only a
 * cache (which need not be flushed either). `retry: false` for one that others write too, which
 * an older text must not be put over later.
 */
export function writeFileInPlaceSync(file: string, text: string, options: { backup?: boolean; flush?: boolean; retry?: boolean; mode?: number } = {}): void {
  const { backup = true, flush = true, retry = true, mode } = options
  if (unread.has(file)) throw new Error(`Not written over, as it could not be read: ${file}`)
  const part = `${file}.tmp`
  try {
    if (flush) writeWholeSync(part, text, mode)
    else counted(part, () => writeFileSync(part, text, { encoding: 'utf8', mode }))
  } catch (err) {
    try {
      unlinkSync(part)
    } catch {
      // Not there.
    }
    if (retry && isDiskFull(err)) writeWaits(file, () => writeFileInPlaceSync(file, text, options))
    else writeDone(file)
    throw err
  }
  if (backup) keepBackup(file)
  renameSyncInTime(part, file)
  fileReplaced(file)
}

const parse = (text: string): { data: unknown } | null => {
  try {
    return { data: JSON.parse(text.replace(/^\uFEFF/, '')) }
  } catch {
    return null
  }
}

function readBackup(file: string, judge: (data: unknown) => JsonVerdict): { text: string; data: unknown } | null {
  try {
    const text = readFileSync(backupOf(file), 'utf8')
    const read = parse(text)
    return read && judge(read.data) === 'usable' ? { text, data: read.data } : null
  } catch {
    return null
  }
}

/** The text of a file, trying one that another program holds again for about a second. */
export function readInTime(file: string): string {
  return counted(file, () => readTrying(file))
}

function readTrying(file: string): string {
  for (let tries = 0; ; tries++) {
    try {
      return readFileSync(file, 'utf8')
    } catch (err) {
      if (!isBusy(err) || tries >= SYNC_TRIES) throw err
      pause(30 * 2 ** tries)
    }
  }
}

/** As readInTime, without holding up the thread, and for as long as renameInTime waits. */
export async function readWhenFree(file: string): Promise<string> {
  for (let tries = 0; ; tries++) {
    try {
      return await readFile(file, 'utf8')
    } catch (err) {
      if (!isBusy(err) || tries >= TRIES) throw err
      await new Promise((r) => setTimeout(r, 20 * 2 ** tries))
    }
  }
}

/** A name for a damaged file that does not replace one put aside before. */
function asideName(file: string): string {
  const first = `${file}.unreadable`
  return existsSync(first) ? `${first}-${Date.now()}` : first
}

/** What a file's reader makes of the JSON in it (see readJsonKeepingUnreadable). */
export type JsonVerdict = 'usable' | 'newer' | 'unusable'

/**
 * What a JSON file holds: null when there is none. A file that is there but is not JSON (cut off
 * by a crash, empty, written over) is put aside as its name with `.unreadable` added, not left
 * for the next write to replace, so what was in it can still be got back by hand; its backup is
 * read in its place. A file that could not be read at all (held by another program, no rights) is
 * left where it is and not written over in this run; its backup stands in for it.
 *
 * `judge` says what the JSON is to the reader. Unusable JSON (of a shape it cannot read) is put
 * aside as a damaged file is. JSON a newer version wrote (a version number this one does not know)
 * is left where it is and not written over in this run, and its backup is not used: going back to
 * that version finds it as it was.
 */
export function readJsonKeepingUnreadable(file: string, judge: (data: unknown) => JsonVerdict = () => 'usable'): unknown {
  if (!existsSync(file)) return null
  let text: string
  try {
    text = readInTime(file)
  } catch (err) {
    unread.add(file)
    noteProblem(file, 'held', `could not be read, and is not written over until the next start: ${String(err)}`)
    return readBackup(file, judge)?.data ?? null
  }
  const read = parse(text)
  const verdict = read ? judge(read.data) : 'unusable'
  if (read && verdict === 'usable') return read.data
  if (verdict === 'newer') {
    unread.add(file)
    noteProblem(file, 'newer', 'was saved by a newer version, and is not written over until the next start')
    return null
  }
  const kept = readBackup(file, judge)
  const aside = asideName(file)
  try {
    if (!kept) {
      renameSync(file, aside)
      noteProblem(file, 'lost', `was damaged, and is kept as ${aside}`)
      return null
    }
    // Leave the original name in place until the atomic replacement. A start in between
    // must find the damaged file to know to use its backup. A missing file can be intentional.
    try {
      linkSync(file, aside)
    } catch {
      copyFileSync(file, aside, constants.COPYFILE_EXCL)
    }
  } catch {
    unread.add(file)
    noteProblem(file, 'held', 'is damaged and could not be put aside; it is not written over until the next start')
    return kept?.data ?? null
  }
  try {
    writeFileInPlaceSync(file, kept.text, { backup: false, retry: false })
  } catch {
    // Recovery can run out of space. A later save can still replace the damaged file.
    damaged.add(file)
  }
  noteProblem(file, 'restored', `was damaged: the copy before it is used, and the damaged one is kept as ${aside}`)
  return kept.data
}
