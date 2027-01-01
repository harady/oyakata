// What each terminal printed, kept on disk so that it is still there above a new start after the
// session host or the computer was restarted (the host keeps it only while it runs). It is written
// now and then, and as the app quits, never on each piece. A chat with no terminal is not kept.

import { app } from 'electron'
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlainSessionId, TERMINAL_MODES_RESET, terminalHistoryRoom, terminalHistoryText, terminalScrollback } from '@oyakata/core'
import type { TerminalEarlier, TerminalSize } from '../shared/api'
import { OutputTail } from '../shared/hostProtocol'
import { savedSettings, sessionById, stateNamingSessions } from './appState'
import { readWhenFree } from './fileInPlace'
import { terminalSizes } from './mainContext'

/** How often what changed is written, and what is kept for sessions that are gone removed (ms). */
const SAVE_EVERY_MS = 60_000

/** What a terminal printed, kept from a new start (see takeTerminalHistory). */
export interface TerminalHistory {
  text: string
  size?: TerminalSize
  /** When it was written, in ms. */
  savedAt: number
}

interface Kept {
  tail: OutputTail
  changed: boolean
  /** The size it was last known to print at: a session that stops as the app quits is forgotten before this is written. */
  size?: TerminalSize
  /** What was kept from before is in `tail`, and the new start has printed nothing yet: the rows the page's terminal had then. */
  before?: number
  /**
   * What is in `tail` from before the process now running, with the size it was printed at: the
   * host does not have it, so drawing again keeps it. `cleared`: a start in this run took it off
   * the screen, so it is kept but not drawn.
   */
  earlier?: TerminalEarlier & { cleared?: boolean }
  /**
   * The saved file could not be read: it is not written over until it has been. `before`: only what
   * it has from before the process now running is wanted (one taken up, which the host sends again).
   */
  unread?: 'all' | 'before'
  /** Being written now, off the main path: written again as the app quits. */
  writing?: boolean
}

const kept = new Map<string, Kept>()
/** Sessions whose saved output was asked for in this run: it is given once. */
const asked = new Set<string>()
let timer: ReturnType<typeof setInterval> | undefined
let saving = false
/** Written for the last time (the app quits): a write still under way is not put in place after it. */
let closed = false

const folder = (): string => join(app.getPath('userData'), 'terminal-history')
const fileOf = (sessionId: string): string => join(folder(), `${sessionId}.json`)

/** What stands between what was kept and what a new process prints (see takeTerminalHistory). */
const between = (rows: number): string => TERMINAL_MODES_RESET + terminalHistoryRoom(rows)

/** What a saved text has from before the last process in it: up to the last `between`, or nothing. */
function beforeLastStart(text: string): string {
  for (let at = text.lastIndexOf(TERMINAL_MODES_RESET); at >= 0; at = text.lastIndexOf(TERMINAL_MODES_RESET, at - 1)) {
    if (/^\r\n\n*\x1b\[H/.test(text.slice(at + TERMINAL_MODES_RESET.length))) return text.slice(0, at)
    if (at === 0) break
  }
  return ''
}

/** What is saved for a session; null when there is nothing to read, undefined when it cannot be read now. */
function savedNow(sessionId: string): TerminalHistory | null | undefined {
  let json: string
  try {
    json = readFileSync(fileOf(sessionId), 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined
  }
  try {
    const saved = JSON.parse(json) as TerminalHistory
    return typeof saved?.text === 'string' ? saved : null
  } catch {
    return null
  }
}

const rowsOf = (sessionId: string, k: Kept): number => terminalSizes.get(sessionId)?.rows ?? k.size?.rows ?? 50

/** Puts what could not be read before ahead of what was printed since. False while it still cannot. */
function readAtLast(sessionId: string, k: Kept): boolean {
  if (!k.unread) return true
  const saved = savedNow(sessionId)
  if (saved === undefined) return false
  const only = k.unread === 'before'
  k.unread = undefined
  const old = saved ? (only ? beforeLastStart(saved.text) : saved.text) : ''
  if (!old) return true
  const rows = rowsOf(sessionId, k)
  const since = k.tail.again()
  const size = sizeOf(saved!)
  k.size ??= size
  k.earlier = k.earlier
    ? { ...k.earlier, text: old + between(rows) + k.earlier.text }
    : { text: old, ...(size ? { size } : {}), ...(only ? {} : { savedAt: Number(saved!.savedAt) || 0 }) }
  k.tail = new OutputTail()
  k.tail.add(since ? old + between(rows) + since : old)
  if (!since) k.before = rows
  return true
}

/**
 * The process that printed last is taken up, still running: what it printed is not from before it,
 * as the host gives that again. So it is taken out of what was read of the file (a session of
 * another machine, whose pane asked for the file before it was known to run on there).
 */
export function noteTerminalTakenUp(sessionId: string): void {
  const k = kept.get(sessionId)
  if (!k) return
  // Not read yet: only what is from before is wanted of it now.
  if (k.unread) k.unread = 'before'
  // Started in this run with nothing printed yet: what is kept is from before it, and stays so.
  if (k.before === undefined || k.earlier?.cleared) return
  k.before = undefined
  if (!k.earlier) return
  const { size } = k.earlier
  // Kept even when empty: the page drew all of the file, and is told to draw none of it.
  k.earlier = { text: beforeLastStart(k.earlier.text), ...(size ? { size } : {}) }
}

/** A new process starts in a session: what was printed until now is from before it. */
export function noteTerminalStarted(sessionId: string): void {
  const k = kept.get(sessionId)
  if (!k || k.before !== undefined) return
  const text = k.tail.again()
  if (!text) return
  // The size is still the one the process before printed at.
  k.earlier = { text, ...(k.size ? { size: { ...k.size } } : {}), cleared: true }
  k.before = rowsOf(sessionId, k)
}

/**
 * What a terminal printed: live, or again from the host (which holds all the process now running
 * printed). Given again, returns what is kept from before that process, to draw above it.
 */
export function noteTerminalOutput(sessionId: string, data: string, again: boolean): TerminalEarlier | undefined {
  if (!isPlainSessionId(sessionId)) return
  let k = kept.get(sessionId)
  if (!k) {
    kept.set(sessionId, (k = { tail: new OutputTail(), changed: true }))
    // Taken up as the app starts: the file has what was before this process, which the host has not.
    if (again) k.unread = 'before'
  }
  const size = terminalSizes.get(sessionId)
  if (size) k.size = { cols: size.cols, rows: size.rows }
  if (again) {
    readAtLast(sessionId, k)
    k.tail = new OutputTail()
    k.before = undefined
    if (k.earlier?.text) k.tail.add(k.earlier.text + between(rowsOf(sessionId, k)))
  } else if (k.before !== undefined) {
    // By the rows it really started with, not those the page had before it was fitted: moved up by
    // fewer, what was kept stays on the screen, and the new start clears it.
    k.tail.add(between(size?.rows ?? k.before))
    k.before = undefined
  }
  k.tail.add(data)
  k.changed = true
  if (!timer && !closed) {
    timer = setInterval(() => void saveChanged(), SAVE_EVERY_MS)
    timer.unref?.()
  }
  if (!again || !k.earlier || k.earlier.cleared) return undefined
  const { cleared: _, ...earlier } = k.earlier
  return earlier
}

/**
 * What a terminal printed before this run of the app, for its first start in this run that is not
 * a taking up of one still running: null after that, or when nothing was kept. What it printed from
 * then on is kept after it, past what the page draws between (see restoreHistory): the modes put
 * back (so a full-screen program's screen left up does not swallow it at the next restart), and the
 * screen moved up (so what the new start draws over its screen is not drawn over what was kept).
 * `rows`: how many rows the page's terminal has.
 */
export async function takeTerminalHistory(sessionId: unknown, rows: unknown): Promise<TerminalHistory | null> {
  if (!isPlainSessionId(sessionId) || !sessionById(sessionId) || asked.has(sessionId) || kept.has(sessionId)) return null
  asked.add(sessionId)
  let saved: TerminalHistory
  let json: string | undefined
  try {
    json = await readWhenFree(fileOf(sessionId))
    saved = JSON.parse(json) as TerminalHistory
  } catch (err) {
    // There, but held by something else: it is not written over, and is read when it can be.
    if (json === undefined && (err as NodeJS.ErrnoException).code !== 'ENOENT' && !kept.has(sessionId)) {
      kept.set(sessionId, { tail: new OutputTail(), changed: false, unread: 'all' })
    }
    return null
  }
  // Started meanwhile: what it prints now is kept.
  if (typeof saved?.text !== 'string' || !saved.text || kept.has(sessionId)) return null
  const tail = new OutputTail()
  tail.add(saved.text)
  const size = sizeOf(saved)
  kept.set(sessionId, { tail, changed: false, earlier: { text: saved.text, ...(size ? { size } : {}), savedAt: Number(saved.savedAt) || 0 }, before: typeof rows === 'number' && Number.isInteger(rows) ? rows : 50, ...(size ? { size } : {}) })
  return { text: saved.text, ...(size ? { size } : {}), savedAt: Number(saved.savedAt) || 0 }
}

/** The size a saved text was printed at, when it says one. */
function sizeOf({ size }: TerminalHistory): TerminalSize | undefined {
  return size && Number.isInteger(size.cols) && Number.isInteger(size.rows) ? { cols: size.cols, rows: size.rows } : undefined
}

/** What is written for a session. */
function toWrite(sessionId: string, k: Kept): string {
  const size = terminalSizes.get(sessionId) ?? k.size
  const text = terminalHistoryText(k.tail.again(), terminalScrollback(savedSettings()))
  return JSON.stringify({ text, ...(size ? { size } : {}), savedAt: Date.now() } satisfies TerminalHistory)
}

/**
 * Removes what was kept for sessions that are gone, in memory and on disk: the files may hold what
 * a terminal printed (a key, say), so none outlives its session for long.
 */
function dropGone(): void {
  // A state that could not be read names no session: nothing is taken for gone then.
  const sessions = stateNamingSessions()?.sessions
  if (!sessions) return
  const there = new Set(sessions.map((s) => s.id))
  for (const sessionId of kept.keys()) if (!there.has(sessionId)) forget(sessionId)
  let names: string[]
  try {
    names = readdirSync(folder())
  } catch {
    return
  }
  for (const name of names) if (!there.has(name.split('.')[0]!)) removeFile(join(folder(), name))
}

/** Writes what changed since it was last written, one file at a time, off the main path. */
async function saveChanged(): Promise<void> {
  if (saving || closed) return
  saving = true
  try {
    dropGone()
    for (const [sessionId, k] of kept) {
      if (!k.changed || closed || !readAtLast(sessionId, k)) continue
      k.changed = false
      k.writing = true
      const part = `${fileOf(sessionId)}.tmp`
      try {
        mkdirSync(folder(), { recursive: true, mode: 0o700 })
        await writeFile(part, toWrite(sessionId, k), { encoding: 'utf8', mode: 0o600 })
        // Quitting meanwhile wrote it anew: this one, older, is not put in place.
        if (closed || kept.get(sessionId) !== k) await unlink(part).catch(() => {})
        else await rename(part, fileOf(sessionId))
      } catch (err) {
        // Tried again with the next look, and what was saved before stays.
        k.changed = true
        await unlink(part).catch(() => {})
        throw err
      } finally {
        k.writing = false
      }
    }
  } catch (err) {
    console.warn('Oyakata could not keep what a terminal printed:', err)
  } finally {
    saving = false
  }
}

/** Writes all that changed (and all being written) at once, as the app quits. */
export function saveTerminalHistoryNow(): void {
  closed = true
  if (timer) clearInterval(timer)
  timer = undefined
  try {
    dropGone()
  } catch {
    // Nothing to read.
  }
  for (const [sessionId, k] of kept) {
    if ((!k.changed && !k.writing) || !readAtLast(sessionId, k)) continue
    k.changed = false
    try {
      mkdirSync(folder(), { recursive: true, mode: 0o700 })
      const part = `${fileOf(sessionId)}.quit.tmp`
      writeFileSync(part, toWrite(sessionId, k), { encoding: 'utf8', mode: 0o600 })
      renameSync(part, fileOf(sessionId))
    } catch (err) {
      console.warn('Oyakata could not keep what a terminal printed:', err)
    }
  }
}

function removeFile(file: string): void {
  try {
    unlinkSync(file)
  } catch {
    // Gone already, or held: tried again later.
  }
}

/** Forgets what a session printed, on disk too (the session was removed). */
function forget(sessionId: string): void {
  kept.delete(sessionId)
  removeFile(fileOf(sessionId))
}

/** Removes what was kept for sessions that are gone: `ids` are the sessions there are. */
export function keepTerminalHistoryOf(ids: readonly string[]): void {
  const wanted = new Set(ids)
  for (const sessionId of kept.keys()) if (!wanted.has(sessionId)) kept.delete(sessionId)
  let names: string[]
  try {
    names = readdirSync(folder())
  } catch {
    return
  }
  for (const name of names) {
    const id = name.split('.')[0]!
    if (!wanted.has(id) || name !== `${id}.json`) removeFile(join(folder(), name))
  }
}
