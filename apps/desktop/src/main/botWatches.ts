// What the bots asked to be told of, kept in the data folder through a restart: the sessions they
// watch (`oyakata session watch`) and those they started to report (`oyakata session new --report`).
// Kept by the bot, not by the conversation that asked: its work conversation is replaced each day.
// What other sessions asked is not kept, as they may not run again (see sessionMail.ts).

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
