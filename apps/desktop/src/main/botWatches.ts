// What the bots asked to be told of, kept in the data folder through a restart: the sessions they
// watch (`oyakata session watch`) and those they started to report (`oyakata session new --report`).
// Kept by the bot, not by the conversation that asked: its work conversation is replaced each day.
// What other sessions asked is not kept, as they may not run again (see sessionMail.ts), but it is
// held here with the bots', while the app runs (SessionWatches).

import { isBotId } from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace.ts'

export interface BotWatches {
  /** Sessions watched, and who watches each (here only bots): told once, then let go. */
  watches: Map<string, Set<string>>
  /** Sessions started to report, and the one each reports to (here only bots). */
  reports: Map<string, string>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What was kept, of the sessions still `there`; nothing when there is no file, or it cannot be read. */
export function readBotWatches(file: string, there: (sessionId: string) => boolean): BotWatches {
  const out: BotWatches = { watches: new Map(), reports: new Map() }
  let raw: unknown
  try {
    raw = readJsonKeepingUnreadable(file)
  } catch {
    return out
  }
  if (!isRecord(raw)) return out
  if (isRecord(raw.watches)) {
    for (const [target, by] of Object.entries(raw.watches)) {
      const bots = Array.isArray(by) ? by.filter(isBotId) : []
      if (bots.length && there(target)) out.watches.set(target, new Set(bots))
    }
  }
  if (isRecord(raw.reports)) for (const [started, to] of Object.entries(raw.reports)) if (isBotId(to) && there(started)) out.reports.set(started, to)
  return out
}

/** Who watches which sessions, and whom those started with --report report to. The bots' part is kept in its file. */
export class SessionWatches {
  /** The session, or bot, each session started to report reports to. */
  readonly reports = new Map<string, string>()
  private readonly watches = new Map<string, Set<string>>()
  /** Bots' watches taken to be told, until they are: still in the file, as the app may go before. One twice: taken again before it was told of the last turn. */
  private readonly telling = new Map<string, string[]>()
  /** Where the bots' are kept; null until they have been read back. */
  private file: string | null = null

  /** Takes up again what was kept in `file`, less the sessions not among `sessions` (the saved state's; not a list, all are kept). */
  restore(file: string, sessions: unknown): void {
    const there = Array.isArray(sessions) ? new Set(sessions.map((s: { id?: unknown } | null) => s?.id)) : null
    const was = readBotWatches(file, (id) => !there || there.has(id))
    for (const [target, by] of was.watches) this.watches.set(target, new Set([...by, ...(this.watches.get(target) ?? [])]))
    for (const [started, to] of was.reports) if (!this.reports.has(started)) this.reports.set(started, to)
    this.file = file
  }

  watch(target: string, by: string): void {
    this.watches.set(target, (this.watches.get(target) ?? new Set()).add(by))
    if (isBotId(by)) this.keep()
  }

  report(started: string, to: string): void {
    this.reports.set(started, to)
    if (isBotId(to)) this.keep()
  }

  watched(target: string): boolean {
    return this.watches.has(target)
  }

  /** Whether a word is still to come to, or of, a session: of one it watches that runs, of one it started to report that is at work, or to one that watches it. */
  wordToCome(sessionId: string, runs: (sessionId: string) => boolean, works: (sessionId: string) => boolean): boolean {
    if (this.watched(sessionId)) return true
    for (const [target, by] of this.watches) if (by.has(sessionId) && runs(target)) return true
    for (const [started, to] of this.reports) if (to === sessionId && works(started)) return true
    return false
  }

  /** How many sessions each session, or bot, watches now, of those that run: one a bot watched before a restart may never be started again. */
  counts(runs: (sessionId: string) => boolean): Map<string, number> {
    const counts = new Map<string, number>()
    for (const [target, by] of this.watches) if (runs(target)) for (const w of by) counts.set(w, (counts.get(w) ?? 0) + 1)
    return counts
  }

  /** Those watching `target`, let go of, to be told now; a bot stays in the file until it is said to be told (`told`). */
  take(target: string): string[] {
    const by = [...(this.watches.get(target) ?? [])]
    this.watches.delete(target)
    const bots = by.filter(isBotId)
    if (bots.length) this.telling.set(target, [...(this.telling.get(target) ?? []), ...bots])
    return by
  }

  told(target: string, by: string): void {
    const telling = this.telling.get(target) ?? []
    const at = telling.indexOf(by)
    if (at < 0) return
    telling.splice(at, 1)
    if (!telling.length) this.telling.delete(target)
    this.keep()
  }

  /** A session that ended watches nothing more. */
  watcherGone(sessionId: string): void {
    for (const [target, by] of this.watches) if (by.delete(sessionId) && !by.size) this.watches.delete(target)
  }

  /** A bot removed is told of nothing more. */
  botRemoved(botId: string): void {
    this.watcherGone(botId)
    for (const [target, by] of this.telling) this.telling.set(target, by.filter((b) => b !== botId))
    for (const [started, to] of this.reports) if (to === botId) this.reports.delete(started)
    this.keep()
  }

  private keep(): void {
    if (!this.file) return
    const watches = new Map(this.watches)
    for (const [target, by] of this.telling) watches.set(target, new Set([...(watches.get(target) ?? []), ...by]))
    writeBotWatches(this.file, { watches, reports: this.reports })
  }
}

/** Keeps the bots' part of both. */
export function writeBotWatches(file: string, all: BotWatches): void {
  const watches = [...all.watches].flatMap(([target, by]) => {
    const bots = [...by].filter(isBotId)
    return bots.length ? [[target, bots] as const] : []
  })
  const reports = [...all.reports].filter(([, to]) => isBotId(to))
  try {
    writeFileInPlaceSync(file, JSON.stringify({ version: 1, watches: Object.fromEntries(watches), reports: Object.fromEntries(reports) }))
  } catch (err) {
    console.warn('Oyakata could not keep what the bots watch:', err)
  }
}
