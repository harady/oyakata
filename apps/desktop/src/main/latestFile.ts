import { mkdirSync, unlinkSync } from 'node:fs'
import { mkdir, rename, unlink } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { backupOf, fileReplaced, isDiskFull, isUnread, prepareBackup, renameInTime, writeDone, writeFileInPlaceSync, writeWaits, writeWhole } from './fileInPlace.ts'

/** How it writes and renames; other ones in tests, which stop between two steps. */
interface Steps {
  write: (file: string, text: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  link?: (from: string, to: string) => Promise<void>
}

/**
 * A small file that holds the newest of a text that changes often, written without holding up the
 * thread: a disk busy with other programs, or one Windows takes a snapshot of, keeps a write waiting
 * for seconds. One write goes at a time, and what changed meanwhile is written after it as the newest
 * text alone, so an older text never lands on a newer one. Each goes to a file of its own name first
 * and is put in place whole. A text the file already holds is not written again.
 *
 * With `backup` the file as it was is kept beside it (see keepBackup). It is put in place by the
 * same write just before the file, so no write touches the backup another one made.
 */
export class LatestFile {
  private readonly path: () => string
  private readonly backup: boolean
  private readonly steps: Steps
  /** What the file is to hold, and what it holds by the last write. */
  private newest: string | null = null
  private kept: string | null = null
  /** Goes up with each save: a write that failed is tried again only for a later one. */
  private asked = 0
  /** Up to which save the file holds. */
  private done = 0
  private writing: Promise<void> | null = null
  /** Goes up as writeNow takes over from a write on its way. */
  private takenOver = 0

  constructor(path: () => string, { backup = false, ...steps }: Partial<Steps> & { backup?: boolean } = {}) {
    this.path = path
    this.backup = backup
    this.steps = { write: writeWhole, rename, ...steps }
  }

  save(text: string): void {
    this.newest = text
    this.asked++
    this.start()
  }

  /** Saves it, and says whether the file came to hold it, or one saved after it. */
  async saved(text: string): Promise<boolean> {
    this.save(text)
    const mine = this.asked
    while (this.done < mine && this.writing) await this.writing
    return this.done >= mine
  }

  /** The write on its way, with what came since; null when there is none. */
  onItsWay(): Promise<void> | null {
    return this.writing
  }

  /**
   * Writes at once what is not written yet, holding up the thread: for the app about to end. A write
   * on its way may be putting its text in place at this very moment, so what the file holds is not
   * known then. Its own file is taken away first: its rename has been done by now, and is written
   * over here, or finds nothing to put in place any more. Its backup likewise. One with a backup is
   * written even when nothing changed: a second time over, the backup holds the newest text too.
   */
  writeNow(text?: string): void {
    if (text !== undefined) {
      this.newest = text
      this.asked++
    }
    if (this.newest === null || (!this.backup && !this.writing && this.newest === this.kept)) return
    const file = this.path()
    this.takenOver++
    for (const part of [partOf(file), partOf(backupOf(file))]) {
      try {
        unlinkSync(part)
      } catch {
        // Not there: not written yet, or in place already.
      }
    }
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileInPlaceSync(file, this.newest, { backup: this.backup, retry: false })
    } catch (err) {
      this.kept = null
      if (isDiskFull(err)) writeWaits(file, () => this.start())
      throw err
    }
    this.holds(this.newest, this.asked)
  }

  private holds(text: string, asked: number): void {
    this.kept = text
    this.done = asked
  }

  private start(): void {
    if (this.writing) return
    // Back to what the file holds: nothing waits for room any more.
    if (this.newest === this.kept) {
      this.done = this.asked
      return writeDone(this.path())
    }
    this.writing = this.write().then((asked) => {
      this.writing = null
      // Saved between the last look and here.
      if (asked !== this.asked) this.start()
    })
  }

  /** Writes until the file holds the newest text, or that one could not be written. Says up to which save it looked. */
  private async write(): Promise<number> {
    const file = this.path()
    const part = partOf(file)
    let asked = this.asked
    if (isUnread(file)) return asked
    while (this.newest !== null && this.newest !== this.kept) {
      const text = this.newest
      const turn = this.takenOver
      const mine = (): boolean => turn === this.takenOver
      asked = this.asked
      try {
        await mkdir(dirname(file), { recursive: true })
        await this.steps.write(part, text)
        if (!mine()) continue
        if (this.backup) await this.keepBackup(file, mine)
        if (!mine()) continue
        await renameInTime(part, file, mine, this.steps.rename)
        if (!mine()) {
          // It was put in place all the same: before writeNow wrote, or after it when its file
          // could not be taken away. Which one is not known, so once more.
          this.kept = null
          continue
        }
        this.holds(text, asked)
        fileReplaced(file)
      } catch (err) {
        // Its file was taken away by writeNow, which wrote the newest text itself.
        if (!mine()) continue
        console.warn(`Oyakata could not write ${basename(file)}:`, err)
        await unlink(part).catch(() => {})
        // Written again once there is room, or with the next change.
        if (isDiskFull(err)) writeWaits(file, () => this.start())
        else writeDone(file)
        if (asked === this.asked) return asked
      }
    }
    if (this.takenOver) await unlink(part).catch(() => {})
    if (this.newest === this.kept) {
      this.done = this.asked
      writeDone(file)
    }
    return asked
  }

  /** The file as it is now becomes its backup, unless writeNow takes over. Without one the write goes on. */
  private async keepBackup(file: string, mine: () => boolean): Promise<void> {
    const part = partOf(backupOf(file))
    try {
      if ((await prepareBackup(file, part, this.steps.link)) && mine()) await renameInTime(part, backupOf(file), mine, this.steps.rename)
    } catch {
      // The backup there was stays.
    }
    // Still there when it was not put in place, or was the same file as the backup already.
    await unlink(part).catch(() => {})
  }
}

const partOf = (file: string): string => `${file}.next.tmp`
