// The lines added to a file that an agent keeps writing to, such as the record of its conversation.

import { closeSync, openSync, readSync, statSync } from 'node:fs'

/** At most this much is read at once; what is not read yet is read next time. */
const READ_AT_ONCE = 4 * 1024 * 1024
/** A line longer than this (a pasted image, say) is skipped. */
const LONGEST_LINE = 16 * 1024 * 1024

export class AddedLines {
  readonly path: string
  private offset: number
  private rest = ''

  /** Reading starts from the end of the file as it is now. */
  constructor(path: string) {
    this.path = path
    this.offset = sizeOf(path)
  }

  /** The whole lines added since the last call; one still being written comes once it ends. */
  take(): string[] {
    const size = sizeOf(this.path)
    // Written anew from the start: read from there.
    if (size < this.offset) {
      this.offset = 0
      this.rest = ''
    }
    if (size === this.offset) return []
    const length = Math.min(size - this.offset, READ_AT_ONCE)
    const buffer = Buffer.alloc(length)
    let fd: number | null = null
    try {
      fd = openSync(this.path, 'r')
      const got = readSync(fd, buffer, 0, length, this.offset)
      this.offset += got
      const lines = (this.rest + buffer.subarray(0, got).toString('utf8')).split('\n')
      this.rest = lines.pop() ?? ''
      if (this.rest.length > LONGEST_LINE) this.rest = ''
      return lines
    } catch {
      // Not readable now: read again next time.
      return []
    } finally {
      if (fd !== null) closeSync(fd)
    }
  }
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}
