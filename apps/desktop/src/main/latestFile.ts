import { unlinkSync } from 'node:fs'
import { rename, unlink } from 'node:fs/promises'
import { isDiskFull, isUnread, renameInTime, writeDone, writeFileInPlaceSync, writeWaits, writeWhole } from './fileInPlace.ts'

/** How it writes and renames; other ones in tests, which stop between two steps. */
interface Steps {
  write: (file: string, text: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
}

/**
 * A small file that holds the newest of a text that changes often, written without holding up the
 * thread: a disk busy with other programs, or one Windows takes a snapshot of, keeps a write waiting
 * for seconds. One write goes at a time, and what changed meanwhile is written after it as the newest
 * text alone, so an older text never lands on a newer one. Each goes to a file of its own name first
 * and is put in place whole. A text the file already holds is not written again.
 */
export class LatestFile {
  private readonly path: () => string
  private readonly steps: Steps
  /** What the file is to hold, and what it holds by the last write. */
  private newest: string | null = null
  private kept: string | null = null
  /** Goes up with each save: a write that failed is tried again only for a later one. */
  private asked = 0
  private writing: Promise<void> | null = null
  /** Goes up as writeNow takes over from a write on its way. */
  private takenOver = 0

  constructor(path: () => string, steps: Partial<Steps> = {}) {
    this.path = path
    this.steps = { write: writeWhole, rename, ...steps }
  }

  save(text: string): void {
    this.newest = text
    this.asked++
    this.start()
  }

  /** The write on its way, with what came since; null when there is none. */
  onItsWay(): Promise<void> | null {
    return this.writing
  }

  /**
   * Writes at once what is not written yet, holding up the thread: for the app about to end. A write
   * on its way may be putting its text in place at this very moment, so what the file holds is not
   * known then. Its own file is taken away first: its rename has been done by now, and is written
   * over here, or finds nothing to put in place any more.
   */
  writeNow(): void {
    if (this.newest === null || (!this.writing && this.newest === this.kept)) return
    const file = this.path()
    this.takenOver++
    try {
      unlinkSync(partOf(file))
    } catch {
      // Not there: not written yet, or in place already.
    }
    try {
      writeFileInPlaceSync(file, this.newest, { backup: false, retry: false })
    } catch (err) {
      this.kept = null
      if (isDiskFull(err)) writeWaits(file, () => this.start())
      throw err
    }
    this.kept = this.newest
  }

  private start(): void {
    if (this.writing) return
    // Back to what the file holds: nothing waits for room any more.
    if (this.newest === this.kept) return writeDone(this.path())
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
        await this.steps.write(part, text)
        if (!mine()) continue
        await renameInTime(part, file, mine, this.steps.rename)
        if (!mine()) {
          // It was put in place all the same: before writeNow wrote, or after it when its file
          // could not be taken away. Which one is not known, so once more.
          this.kept = null
          continue
        }
        this.kept = text
        writeDone(file)
      } catch (err) {
        // Its file was taken away by writeNow, which wrote the newest text itself.
        if (!mine()) continue
        await unlink(part).catch(() => {})
        // Written again once there is room, or with the next change.
        if (isDiskFull(err)) writeWaits(file, () => this.start())
        else writeDone(file)
        if (asked === this.asked) return asked
      }
    }
    if (this.takenOver) await unlink(part).catch(() => {})
    if (this.newest === this.kept) writeDone(file)
    return asked
  }
}

const partOf = (file: string): string => `${file}.next.tmp`
