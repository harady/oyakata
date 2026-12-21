// What each terminal printed, kept on disk so that it is still there above a new start after the
// session host or the computer was restarted (the host keeps it only while it runs). It is written
// now and then, and as the app quits, never on each piece. A chat with no terminal is not kept.

import { app } from 'electron'
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlainSessionId, terminalHistoryText, terminalScrollback } from '@oyakata/core'
import type { TerminalSize } from '../shared/api'
import { OutputTail } from '../shared/hostProtocol'
import { savedSettings, sessionById } from './appState'
import { terminalSizes } from './mainContext'

/** How often what changed is written (ms). */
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
}

const kept = new Map<string, Kept>()
/** Sessions whose saved output was asked for in this run: it is given once. */
const asked = new Set<string>()
let timer: ReturnType<typeof setInterval> | undefined
let saving = false

const folder = (): string => join(app.getPath('userData'), 'terminal-history')
const fileOf = (sessionId: string): string => join(folder(), `${sessionId}.json`)

/** What a terminal printed: live, or again from the host (which then holds all there is). */
export function noteTerminalOutput(sessionId: string, data: string, again: boolean): void {
  if (!isPlainSessionId(sessionId)) return
  let k = kept.get(sessionId)
  if (!k || again) kept.set(sessionId, (k = { tail: new OutputTail(), changed: true }))
  k.tail.add(data)
  k.changed = true
  timer ??= setInterval(() => void saveChanged(), SAVE_EVERY_MS)
  timer.unref?.()
}

/**
 * What a terminal printed before this run of the app, for its first start in this run that is not
 * a taking up of one still running: null after that, or when nothing was kept. What it printed from
 * then on is kept after it.
 */
export function takeTerminalHistory(sessionId: unknown): TerminalHistory | null {
  if (!isPlainSessionId(sessionId) || !sessionById(sessionId) || asked.has(sessionId) || kept.has(sessionId)) return null
  asked.add(sessionId)
  let saved: TerminalHistory
  try {
    saved = JSON.parse(readFileSync(fileOf(sessionId), 'utf8')) as TerminalHistory
  } catch {
    return null
  }
  if (typeof saved?.text !== 'string' || !saved.text) return null
  const tail = new OutputTail()
  tail.add(saved.text)
  kept.set(sessionId, { tail, changed: false })
  const size = saved.size && Number.isInteger(saved.size.cols) && Number.isInteger(saved.size.rows) ? { cols: saved.size.cols, rows: saved.size.rows } : undefined
  return { text: saved.text, ...(size ? { size } : {}), savedAt: Number(saved.savedAt) || 0 }
}

/** What is written for a session, or null when it is gone (its file is then removed). */
function toWrite(sessionId: string, k: Kept): string | null {
  if (!sessionById(sessionId)) return null
  const size = terminalSizes.get(sessionId)
  const text = terminalHistoryText(k.tail.again(), terminalScrollback(savedSettings()))
  return JSON.stringify({ text, ...(size ? { size } : {}), savedAt: Date.now() } satisfies TerminalHistory)
}

/** Writes what changed since it was last written, one file at a time, off the main path. */
async function saveChanged(): Promise<void> {
  if (saving) return
  saving = true
  try {
    for (const [sessionId, k] of kept) {
      if (!k.changed) continue
      k.changed = false
      const json = toWrite(sessionId, k)
      if (json === null) {
        forget(sessionId)
        continue
      }
      mkdirSync(folder(), { recursive: true, mode: 0o700 })
      const part = `${fileOf(sessionId)}.tmp`
      await writeFile(part, json, { encoding: 'utf8', mode: 0o600 })
      await rename(part, fileOf(sessionId))
    }
  } catch (err) {
    console.warn('Oyakata could not keep what a terminal printed:', err)
  } finally {
    saving = false
  }
}

/** Writes all that changed at once, as the app quits. */
export function saveTerminalHistoryNow(): void {
  if (timer) clearInterval(timer)
  timer = undefined
  for (const [sessionId, k] of kept) {
    if (!k.changed) continue
    k.changed = false
    try {
      const json = toWrite(sessionId, k)
      if (json === null) {
        forget(sessionId)
        continue
      }
      mkdirSync(folder(), { recursive: true, mode: 0o700 })
      const part = `${fileOf(sessionId)}.tmp`
      writeFileSync(part, json, { encoding: 'utf8', mode: 0o600 })
      renameSync(part, fileOf(sessionId))
    } catch (err) {
      console.warn('Oyakata could not keep what a terminal printed:', err)
    }
  }
}

/** Forgets what a session printed, on disk too (the session was removed). */
function forget(sessionId: string): void {
  kept.delete(sessionId)
  try {
    unlinkSync(fileOf(sessionId))
  } catch {
    // Never written.
  }
}

/** Removes what was kept for sessions that are gone: `ids` are the sessions there are. */
export function keepTerminalHistoryOf(ids: readonly string[]): void {
  const wanted = new Set(ids)
  let names: string[]
  try {
    names = readdirSync(folder())
  } catch {
    return
  }
  for (const name of names) {
    const id = name.replace(/\.json(\.tmp)?$/, '')
    if (wanted.has(id) && name.endsWith('.json')) continue
    try {
      unlinkSync(join(folder(), name))
    } catch {
      // Gone already, or held: tried again at the next start.
    }
  }
}
