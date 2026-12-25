import { unlink } from 'node:fs/promises'
import { isDiskFull, isUnread, renameInTime, writeDone, writeFileInPlaceSync, writeWaits, writeWhole } from './fileInPlace.ts'

/**
 * A small file that holds the newest of a text that changes often, written without holding up the
 * thread: a disk busy with other programs, or one Windows takes a snapshot of, keeps a write waiting
 * for seconds. One write goes at a time, and what changed meanwhile is written after it as the newest
 * text alone, so an older text never lands on a newer one. Each goes to a file of its own name first
 * and is put in place whole. A text the file already holds is not written again.
 */
export class LatestFile {
  private readonly path: () => string
  /** What the file is to hold, and what it holds by the last write. */
  private newest: string | null = null
  private kept: string | null = null
  private writing: Promise<void> | null = null
  /** Goes up as writeNow takes over from a write on its way. */
  private takenOver = 0

  constructor(path: () => string) {
    this.path = path
  }

  save(text: string): void {
    this.newest = text
    this.start()
  }

  /** The write on its way, with what came since; null when there is none. */
  onItsWay(): Promise<void> | null {
    return this.writing
  }

  /** Writes at once what is not written yet, holding up the thread: for the app about to end. */
  writeNow(): void {
    if (this.newest === null || this.newest === this.kept) return
    this.takenOver++
    writeFileInPlaceSync(this.path(), this.newest, { backup: false })
    this.kept = this.newest
  }

  private start(): void {
    if (this.writing || this.newest === this.kept) return
    this.writing = this.write().then((written) => {
      this.writing = null
      // Saved between the last look and here.
      if (written) this.start()
    })
  }

  /** False when it could not be written: the next change tries again. */
  private async write(): Promise<boolean> {
    const file = this.path()
    const part = `${file}.next.tmp`
    if (isUnread(file)) return false
    while (this.newest !== null && this.newest !== this.kept) {
      const text = this.newest
      const turn = this.takenOver
      const mine = (): boolean => turn === this.takenOver
      try {
        await writeWhole(part, text)
        if (!mine()) continue
        await renameInTime(part, file, mine)
        // Taken over as it was put in place: which of the two is there is not known, so once more.
        this.kept = mine() ? text : null
        writeDone(file)
      } catch (err) {
        await unlink(part).catch(() => {})
        // Written again once there is room, or with the next change.
        if (isDiskFull(err)) writeWaits(file, () => this.start())
        return false
      }
    }
    if (this.takenOver) await unlink(part).catch(() => {})
    return true
  }
}
