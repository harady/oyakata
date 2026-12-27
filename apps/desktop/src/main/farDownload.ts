// A file of a session's folder on another machine, saved on this computer where the person says. It is
// read there a piece at a time by the folder worker (see filePiece in readFiles.ts), which looks at each
// request as at any other, so it holds up no list and is never whole in memory. It is written beside
// where it goes, under a name of its own, and takes its place only once it is all there.

import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { link, lstat, open, rm, statfs } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { isPlaceIn, machineKey, parsePlace, type Session } from '@oyakata/core'
import type { FarDownload, FarDownloadProblem } from '../shared/api'
import { FILE_PIECE_BYTES, type FilePiece, type FilePieceProblem } from '../shared/farFolderJobs'
import { isDiskFull, renameInTime, writeWholeSync } from './fileInPlace.ts'

/** Pieces asked for ahead of the one being written: a connection with a long way to go is kept busy. */
const AHEAD = 3
/** From one machine at once, at most. */
const AT_ONCE = 3
/** Rows of finished ones that are kept. */
const FINISHED_MAX = 10
const TELL_MS = 150

class Stopped extends Error {
  readonly why: FarDownloadProblem
  constructor(why: FarDownloadProblem) {
    super(why)
    this.why = why
  }
}

/** Bytes a name offered has at most: 255 is the most of the common systems, and the save window may add to it. */
const NAME_MAX = 240

/** As much of `text` as fits in `bytes`, by whole letters. */
function fitting(text: string, bytes: number): string {
  let kept = ''
  for (const letter of text) {
    bytes -= Buffer.byteLength(letter)
    if (bytes < 0) break
    kept += letter
  }
  return kept
}

/** A name for the file here that any system takes: the last part of its own. */
export function nameHere(path: string): string {
  const name = path.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '').trimStart()
  const named = !name || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) ? `download${name ? `-${name}` : ''}` : name
  if (Buffer.byteLength(named) <= NAME_MAX) return named
  const ending = extname(named)
  const kept = Buffer.byteLength(ending) <= 20 ? ending : ''
  return fitting(named.slice(0, named.length - kept.length), NAME_MAX - Buffer.byteLength(kept)).replace(/[. ]+$/, '') + kept
}

/** Unfinished files of earlier runs that are looked for at each start, at most: a folder deleted since never comes back. */
const LEFT_MAX = 20
const PART_NAME = /^oyakata-[0-9a-f-]{36}\.part$/

/** The unfinished files, noted so that the next start removes those an app that ended at once has left. */
let noteFile: string | null = null
const unfinished = new Set<string>()
function noteUnfinished(): void {
  if (!noteFile) return
  try {
    if (unfinished.size) writeWholeSync(noteFile, JSON.stringify([...unfinished]))
    else rmSync(noteFile, { force: true })
  } catch (err) {
    console.warn(`Unfinished downloads could not be noted: ${(err as NodeJS.ErrnoException).code ?? 'unknown'}`)
  }
}

export function startFarDownloads(file: string): void {
  noteFile = file
  let left: unknown
  try {
    left = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  const parts = Array.isArray(left) ? left.filter((path): path is string => typeof path === 'string' && isAbsolute(path) && PART_NAME.test(basename(path))) : []
  void Promise.all(parts.slice(-LEFT_MAX).map(async (path) => {
    const removed = await rm(path, { force: true }).then(() => true, () => false)
    // Still held by something, or on a drive that is not connected: noted on, for the next start.
    if (!removed || !(await lstat(dirname(path)).catch(() => null))) unfinished.add(path)
  })).then(noteUnfinished)
}

export interface FetchFrom {
  /** A piece of the file from `at`, of the very file `word` tells (none yet for the first); or why there is none. */
  piece: (at: number, word: string | null) => Promise<FilePiece | { error: FilePieceProblem | 'apart' }>
  /** Whether the session it is read for is still what it was. */
  holds: () => boolean
}

/** What a piece holds, when it is one: what a machine says is not taken as it comes. */
function bytesOf(piece: FilePiece, at: number, size: number, word: string): Buffer {
  const wanted = Math.min(FILE_PIECE_BYTES, size - at)
  if (piece.word !== word || piece.size < size) throw new Stopped('changed')
  if (typeof piece.data !== 'string' || piece.data.length > (FILE_PIECE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(piece.data)) throw new Stopped('unreadable')
  // Its last piece is longer once more has been written to the file: it comes as long as it was.
  const bytes = Buffer.from(piece.data, 'base64').subarray(0, wanted)
  if (bytes.length !== wanted) throw new Stopped('unreadable')
  return bytes
}

/**
 * Saves the file `first` is the first piece of to `to`. `over`: the person chose to have what is there
 * replaced; else one that has come there meanwhile stays. Whatever stops it, nothing is left of it, and what
 * was at `to` is as it was.
 */
export async function fetchFile(from: FetchFrom, first: FilePiece, to: string, over: boolean, signal: AbortSignal, progress: (received: number) => void): Promise<void> {
  const { size, word } = first
  const part = join(dirname(to), `oyakata-${randomUUID()}.part`)
  const go = (): void => {
    if (signal.aborted) throw new Stopped('cancelled')
    if (!from.holds()) throw new Stopped('session')
  }
  go()
  const room = await statfs(dirname(to), { bigint: true }).catch(() => null)
  // One that says nothing of itself (some network drives) has 0 blocks in all.
  if (room && room.blocks > 0n && room.bavail * room.bsize < BigInt(size)) throw new Stopped('space')
  unfinished.add(part)
  noteUnfinished()
  let removed = false
  try {
    const file = await open(part, 'wx', 0o644)
    try {
      const ahead: ReturnType<FetchFrom['piece']>[] = []
      let next = FILE_PIECE_BYTES
      const ask = (): void => {
        while (ahead.length < AHEAD && next < size) {
          const asked = from.piece(next, word)
          asked.catch(() => {})
          ahead.push(asked)
          next += FILE_PIECE_BYTES
        }
      }
      let piece: Awaited<ReturnType<FetchFrom['piece']>> = first
      const stopped = new Promise<never>((_done, fail) => signal.addEventListener('abort', () => fail(new Stopped('cancelled')), { once: true }))
      stopped.catch(() => {})
      for (let at = 0; at < size; at += FILE_PIECE_BYTES) {
        if (at) piece = await Promise.race([ahead.shift()!, stopped])
        go()
        if ('error' in piece) throw new Stopped(piece.error)
        const bytes = bytesOf(piece, at, size, word)
        ask()
        await file.writeFile(bytes)
        progress(at + bytes.length)
      }
      await file.sync()
    } finally {
      await file.close()
    }
    go()
    if (over) await renameInTime(part, to)
    else await placeNew(part, to)
    removed = true
  } catch (err) {
    if (err instanceof Stopped) throw err
    console.warn(`A file of another machine could not be saved here: ${(err as NodeJS.ErrnoException).code ?? 'unknown'}`)
    throw new Stopped(isDiskFull(err) ? 'space' : 'write')
  } finally {
    if (!removed) removed = await rm(part, { force: true, maxRetries: 3 }).then(() => true, () => false)
    // One that could not be removed now stays noted, for the next start.
    if (removed) unfinished.delete(part)
    noteUnfinished()
  }
}

/** Gives the whole file its name, but for one that has come there since the person chose it. */
async function placeNew(part: string, to: string): Promise<void> {
  try {
    await link(part, to)
    await rm(part, { force: true })
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'EEXIST') throw new Stopped('taken')
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK', 'EISDIR', 'EINVAL', 'UNKNOWN'].includes(code ?? '')) throw err
    // A drive without links (exFAT, some network ones).
    if (await lstat(to).catch(() => null)) throw new Stopped('taken')
    await renameInTime(part, to)
  }
}

/** One of the app's windows, as far as this goes. */
export interface DownloadPage {
  isDestroyed: () => boolean
  send: (channel: string, ...args: unknown[]) => void
  once: (event: 'destroyed', listener: () => void) => unknown
}

interface Entry {
  row: FarDownload
  machine: string
  stop: AbortController | null
  done: Promise<void>
}
const shelves = new Map<DownloadPage, Entry[]>()

export const farDownloads = (page: DownloadPage): FarDownload[] => (shelves.get(page) ?? []).map(({ row }) => row).reverse()
const tell = (page: DownloadPage): void => {
  if (!page.isDestroyed()) page.send('files:downloads-changed', farDownloads(page))
}

export interface DownloadWith {
  piece: (place: string, at: number, word: string | null) => ReturnType<FetchFrom['piece']>
  sessions: () => readonly Session[]
  /** The folders a session shows: its own, and its project's others. */
  folders: (session: Session) => readonly string[]
  /** Whether the machine that answers to a session's machine's name is the one it was started on. */
  current: (session: Session) => boolean
  /** Asks the person where it goes; null when they choose nothing. */
  choose: (name: string) => Promise<string | null>
}

/**
 * Asks where the file at `place` goes and starts saving it there: null once it has started, or nothing was
 * chosen; else why not. How it goes on is told to the page (see farDownloads).
 */
export async function downloadFar(page: DownloadPage, place: unknown, use: DownloadWith): Promise<FarDownloadProblem | null> {
  const machine = typeof place === 'string' ? parsePlace(place)?.machine : null
  if (typeof place !== 'string' || !machine) return 'unreadable'
  // The very session it is read for: that one goes on, in the same folder, on the same machine.
  const session = use.sessions().find((s) => !s.archived && !s.draft && use.folders(s).some((folder) => isPlaceIn(place, folder)) && use.current(s))
  if (!session) return 'session'
  const holds = (): boolean => {
    const now = use.sessions().find((s) => s.id === session.id)
    return !!now && !now.archived && !now.draft && now.cwd === session.cwd && use.current(now)
  }
  const key = machineKey(place)!
  const busy = (): boolean => [...shelves.values()].flat().filter((e) => e.stop && e.machine === key).length >= AT_ONCE
  if (busy()) return 'busy'
  const first = await use.piece(place, 0, null)
  if ('error' in first) return first.error
  if (!Number.isSafeInteger(first.size) || first.size < 0 || typeof first.word !== 'string') return 'unreadable'
  const to = await use.choose(nameHere(place))
  if (!to || page.isDestroyed()) return null
  const there = await lstat(to).catch(() => null)
  if (there?.isDirectory()) return 'write'
  if (busy()) return 'busy'

  const stop = new AbortController()
  const entry: Entry = { row: { id: randomUUID(), name: basename(to), path: to, machine: machine.name, received: 0, total: first.size, status: 'progressing' }, machine: key, stop, done: Promise.resolve() }
  if (!shelves.has(page)) {
    shelves.set(page, [])
    page.once('destroyed', () => {
      for (const e of shelves.get(page) ?? []) e.stop?.abort()
      shelves.delete(page)
    })
  }
  const entries = shelves.get(page)!
  entries.push(entry)
  let told = 0
  const end = (more: Partial<FarDownload>): void => {
    entry.stop = null
    entry.row = { ...entry.row, ...more }
    const finished = entries.filter((e) => !e.stop)
    for (const old of finished.slice(0, -FINISHED_MAX)) entries.splice(entries.indexOf(old), 1)
    tell(page)
  }
  entry.done = fetchFile({ piece: (at, word) => use.piece(place, at, word), holds }, first, to, !!there, stop.signal, (received) => {
    entry.row = { ...entry.row, received }
    if (Date.now() - told < TELL_MS) return
    told = Date.now()
    tell(page)
  }).then(
    () => end({ status: 'completed' }),
    (err: unknown) => {
      const why = err instanceof Stopped ? err.why : 'write'
      end(why === 'cancelled' ? { status: 'cancelled' } : { status: 'interrupted', why })
    },
  )
  tell(page)
  return null
}

/** Whether something was done: one that is under way is stopped, a finished one shown in its folder, or its row let go. */
export function actOnFarDownload(page: DownloadPage, id: unknown, action: unknown, reveal: (path: string) => void): boolean {
  const entries = shelves.get(page)
  const entry = entries?.find((e) => e.row.id === id)
  if (!entries || !entry) return false
  if (action === 'cancel' && entry.stop) entry.stop.abort()
  else if (action === 'dismiss' && !entry.stop) {
    entries.splice(entries.indexOf(entry), 1)
    tell(page)
  } else if (action === 'reveal' && entry.row.status === 'completed') reveal(entry.row.path)
  else return false
  return true
}

const underWay = (): Entry[] => [...shelves.values()].flat().filter((e) => e.stop)
export const farDownloadsGoing = (): boolean => underWay().length > 0

/** As the app quits: stops those under way, and waits until nothing of them is left; null when there are none. */
export function stopFarDownloads(): Promise<unknown> | null {
  const going = underWay()
  for (const { stop } of going) stop!.abort()
  return going.length ? Promise.all(going.map(({ done }) => done)) : null
}
