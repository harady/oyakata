// A conversation's file as one run of bytes, whatever files it is made of.
//
// Codex does not write what was said before into a copy of a conversation (`thread/fork`): the
// copy's file starts with its own first turn, and its first line (`history_base`) names the file it
// goes on from, and how many bytes of that belong to it (checked with Codex 0.180.0). That file can
// be a copy too. Here those bytes come first, then the file's own, so all that finds its way
// in a conversation by places in its file (chatRead.ts and what uses it) works as with any other.
//
// Claude Code writes a copy whole, but only from the last compaction on (checked with 2.1.357). Of one
// carried here from another machine the rest is in no other record here, so what the file it was
// carried in has before that comes first (see carriedBefore).

import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { isValidVendorSessionId } from '@oyakata/core'

/** The most of a file looked through for the end of its first line, which holds the agent's instructions too. */
const FIRST_LINE_MAX = 4 * 1024 * 1024
/** A copy of a copy, and so on, is followed this far back. */
const DEEPEST = 50
/** How many files' first lines are remembered: a chat that is followed is opened again and again. */
const REMEMBERED = 500

interface Base {
  id: string
  /** How much of its file belongs to the copy. */
  end: number
  path: string | null
}

/** What each file goes on from, by its path; null: it holds its whole conversation. */
const bases = new Map<string, Base | null>()

function readFull(fd: number, into: Buffer, at: number): number {
  let read = 0
  while (read < into.length) {
    const got = readSync(fd, into, read, into.length - read, at + read)
    if (!got) break
    read += got
  }
  return read
}

/** What a Codex file goes on from, from its first line; undefined while that is not whole. */
function baseIn(fd: number): Omit<Base, 'path'> | null | undefined {
  for (let length = 64 * 1024; ; length *= 4) {
    const buf = Buffer.alloc(Math.min(length, FIRST_LINE_MAX))
    const data = buf.subarray(0, readFull(fd, buf, 0))
    const end = data.indexOf(0x0a)
    if (end === -1) {
      if (data.length < buf.length) return undefined
      if (length >= FIRST_LINE_MAX) return null
      continue
    }
    try {
      const line = JSON.parse(data.subarray(0, end).toString('utf8')) as { type?: unknown; payload?: { history_base?: { thread_id?: unknown; end_byte_offset?: unknown } } } | null
      const base = line?.type === 'session_meta' ? line.payload?.history_base : undefined
      if (base && isValidVendorSessionId(base.thread_id) && Number.isSafeInteger(base.end_byte_offset) && (base.end_byte_offset as number) > 0) {
        return { id: base.thread_id, end: base.end_byte_offset as number }
      }
    } catch {
      // Not a line of Codex's: nothing it goes on from.
    }
    return null
  }
}

/** How much of a carried file comes before each record that goes on from it, by both paths. */
const carriedLengths = new Map<string, number>()
/** Before a record's first message come only short lines of Claude Code's own. */
const FIRST_MESSAGE_WITHIN = 1024 * 1024

/** Where in the carried file the message is that a record starts with, as copies keep the messages' IDs; undefined while it has none yet. */
function carriedBefore(own: number, carried: number): number | undefined {
  const start = Buffer.alloc(FIRST_MESSAGE_WITHIN)
  const lines = start.subarray(0, readFull(own, start, 0)).toString('utf8').split('\n').slice(0, -1)
  const first = lines.map(uuidOf).find((uuid) => uuid !== undefined)
  if (!first) return undefined
  const all = Buffer.alloc(fstatSync(carried).size)
  readFull(carried, all, 0)
  const needle = Buffer.from(`"uuid":${JSON.stringify(first)}`)
  for (let hit = all.indexOf(needle); hit !== -1; hit = all.indexOf(needle, hit + 1)) {
    const from = all.lastIndexOf(0x0a, hit) + 1
    const to = all.indexOf(0x0a, hit)
    if (uuidOf(all.subarray(from, to === -1 ? undefined : to).toString('utf8')) === first) return from
  }
  return 0
}

function uuidOf(line: string): string | undefined {
  try {
    const { uuid } = JSON.parse(line) as { uuid?: unknown }
    return typeof uuid === 'string' ? uuid : undefined
  } catch {
    return undefined
  }
}

/** A conversation opened to read, by places in it (bytes from its beginning). */
export class ConversationParts {
  /** A chat can still show the recent part when earlier records are missing. An export cannot. */
  complete = true
  /** The files before its own, the earliest first, with where each starts and ends in the conversation. */
  private readonly before: { fd: number; start: number; end: number }[] = []
  private readonly own: number
  /** Where its own file starts in it: 0 when that holds it all. */
  readonly ownStart: number

  /** Opens it, or throws as `openSync` does. `find`: where the file of a conversation it goes on from is; `carried`: the file it was carried here in. */
  constructor(path: string, find?: (id: string) => string | null, carried?: string) {
    this.own = openSync(path, 'r')
    const earlier: { fd: number; length: number }[] = []
    if (find) this.follow(path, find, earlier)
    if (carried) this.goOnFrom(path, carried, earlier)
    let at = 0
    for (const { fd, length } of earlier.reverse()) {
      this.before.push({ fd, start: at, end: at + length })
      at += length
    }
    this.ownStart = at
  }

  /** Opens the file it was carried in, when that has something before where this one starts. */
  private goOnFrom(path: string, carried: string, into: { fd: number; length: number }[]): void {
    let fd: number
    try {
      fd = openSync(carried, 'r')
    } catch {
      // Taken away since: what Claude Code wrote is all there is.
      this.complete = false
      return
    }
    const key = `${path}\n${carried}`
    let length = carriedLengths.get(key)
    if (length === undefined) {
      const found = carriedBefore(this.own, fd)
      if (found === undefined) this.complete = false
      length = found ?? 0
      if (found !== undefined) carriedLengths.set(key, length)
    }
    if (length) into.push({ fd, length })
    else closeSync(fd)
  }

  /** Opens what it goes on from. What cannot be found or read is left out, with all before it. */
  private follow(path: string, find: (id: string) => string | null, into: { fd: number; length: number }[]): void {
    const seen = new Set([path])
    let fd = this.own
    while (into.length < DEEPEST) {
      let base = bases.get(path)
      if (base === undefined) {
        const said = baseIn(fd)
        if (said === undefined) return
        base = said && { ...said, path: find(said.id) }
        if (bases.size >= REMEMBERED) bases.clear()
        bases.set(path, base)
      }
      if (!base) return
      if (!base.path || seen.has(base.path)) {
        this.complete = false
        bases.delete(path)
        return
      }
      let next: number
      try {
        next = openSync(base.path, 'r')
      } catch {
        // Moved since (Codex archives a conversation so): looked for again the next time.
        this.complete = false
        bases.delete(path)
        return
      }
      const length = wholeLinesTo(next, base.end)
      if (!length) {
        this.complete = false
        closeSync(next)
        return
      }
      into.push({ fd: next, length })
      seen.add(base.path)
      path = base.path
      fd = next
    }
    this.complete = false
  }

  get size(): number {
    return this.ownStart + fstatSync(this.own).size
  }

  /** Reads `length` bytes at `at` (fewer at its end). */
  read(at: number, length: number): Buffer {
    const buf = Buffer.alloc(length)
    return buf.subarray(0, this.readInto(buf, length, at))
  }

  /** Fills the first `length` bytes of `buf` from `at`; how many there were. */
  readInto(buf: Buffer, length: number, at: number): number {
    let done = 0
    for (const part of this.before) {
      const from = at + done
      if (done >= length || from >= part.end) continue
      const got = readFull(part.fd, buf.subarray(done, done + Math.min(length - done, part.end - from)), from - part.start)
      done += got
      // Cut short under it: nothing after that is where it should be.
      if (from + got < part.end) return done
    }
    return done < length ? done + readFull(this.own, buf.subarray(done, length), at + done - this.ownStart) : done
  }

  close(): void {
    closeSync(this.own)
    for (const part of this.before) closeSync(part.fd)
  }
}

/** `end`, where a line of the file ends, with its line break; 0 when no line ends there. */
function wholeLinesTo(fd: number, end: number): number {
  const around = Buffer.alloc(2)
  const read = readFull(fd, around, end - 1)
  if (read >= 1 && around[0] === 0x0a) return end
  return read === 2 && around[1] === 0x0a ? end + 1 : 0
}
