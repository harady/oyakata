// A bot waking by itself: what comes in for it (a report of a session it started, a message from
// another session, an item gone quiet) is kept, and given to its work conversation together, at
// most so many times a day and not while its agent's plan is nearly used up. Whether to wake it now
// is decided here alone (botWakeDecision), from the time, what is kept, its wakes today and its
// agent's usage, so it can be checked without the app. The app keeps the entries and the wakes
// (see the desktop app's main/botWakes.ts), and wakes the bot when this says so.

import type { Bot, BotLimits } from './bots.ts'
import { isClosed, type Item } from './items.ts'
import { currentWindows, type VendorUsage } from './usage.ts'
import type { SessionStatus } from './status.ts'

/** Something that came in for a bot, kept until it is given to its work conversation. */
export interface BotInboxEntry {
  /** When it came. */
  at: number
  /** A session's report or question, a message from another session, an item gone quiet, a scheduled task's prompt (it is due: it waits as short as what the person asked for), or news of a pull request it watches (the same). */
  kind: 'report' | 'mail' | 'item' | 'schedule' | 'pull-request'
  /** The session it came from, if one. */
  from?: string
  /** That session's title, as it was then. */
  fromTitle?: string
  /** The item it is about, if one. */
  item?: number
  text: string
  /** The scheduled task's run it is, to be recorded as failed when the turn it is given fails. */
  run?: { taskId: string; at: number }
  /** Given before, in a turn its agent's usage limit stopped, and kept again: how many times over since the person last let the bot go on. */
  limited?: number
}

/** How long the first thing to come in waits for others, to be given together. */
export const BOT_GATHER_MS = 3 * 60_000
/** The same once half of the day's wakes are used. */
export const BOT_GATHER_SLOW_MS = 15 * 60_000
/**
 * How long what the person asked for waits (an item they took up from the bot's suggestion): only
 * for a second tap or two to come with it. It wakes the bot, with all that is kept, and counts as a wake.
 */
export const BOT_GATHER_URGENT_MS = 30_000
/** Failed wakes in a row after which the bot is paused, and the person told. */
export const BOT_FAILURES_TO_PAUSE = 3
/** Failed looks in a row after which it stops looking around (its wakes go on), and the person is told. */
export const BOT_LOOK_FAILURES_TO_STOP = 10
/** The extra wakes "Allow 10 more today" gives. */
export const BOT_EXTRA_WAKES = 10
/** A work conversation that has read more than this is replaced by a new one (and on a new day). */
export const BOT_WORK_TOKENS_MAX = 100_000
/** How long each entry's words, and all of them together, may be in a wake's message. */
export const BOT_ENTRY_TEXT_MAX = 4_000
export const BOT_WAKE_TEXT_MAX = 24_000

/** Midnight before `now`, on this computer's clock. */
export function startOfLocalDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** The next midnight after `now`, on this computer's clock. */
export function nextLocalMidnight(now: number): number {
  // By the date of `now`: where the clocks skip midnight (Santiago, Havana), the start of that day is 01:00,
  // and a day added to it would give 01:00 of the next day too.
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

/** The day `now` is in, as kept with the extra wakes given for it ("2026-12-18"). */
export function localDayKey(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** How many of these wakes were today. */
export function wakesToday(wakes: readonly number[], now: number): number {
  const from = startOfLocalDay(now)
  return wakes.filter((at) => at >= from && at <= now).length
}

/** The wakes a bot has today: its limit, and the extra the person gave for today. */
export function wakesAllowedToday(limits: Pick<BotLimits, 'wakesPerDay'>, extra: { day: string; wakes: number } | undefined, now: number): number {
  return limits.wakesPerDay + (extra && extra.day === localDayKey(now) ? extra.wakes : 0)
}

/** Why a bot does not wake by itself now, whatever is kept for it: shown on its row. Null when it may. */
export type BotStop =
  | { kind: 'paused' }
  /** Its wakes for today are used; it may again at midnight. */
  | { kind: 'limit'; until: number }
  /** Its agent's plan is used past its limit in this window; it may once the window resets (null: not known when). */
  | { kind: 'usage'; percent: number; label: string; until: number | null }

export interface BotWakeInput {
  now: number
  /** When the first of what is kept came; null when nothing is. */
  firstAt: number | null
  /** When the first of what the person asked for came, if any of it is kept: it does not wait as long. */
  urgentAt?: number | null
  /** Its wakes today, and how many it has. */
  wakes: number
  allowed: number
  limits: Pick<BotLimits, 'usagePercent'>
  paused: boolean
  /** Its agent's usage, as last read (none for an agent whose usage is not known: then the wakes alone count). */
  usage?: VendorUsage | null
  /** Its last turn was stopped by its agent's usage limit, which holds until then. */
  limitedUntil?: number
  /** Its work conversation is at a turn now. */
  busy: boolean
  /** How long what comes in waits for more, when not BOT_GATHER_MS and BOT_GATHER_SLOW_MS (a check). */
  gather?: { first: number; slow: number }
}

export function botStop(input: Omit<BotWakeInput, 'firstAt' | 'busy'>): BotStop | null {
  if (input.paused) return { kind: 'paused' }
  if (input.wakes >= input.allowed) return { kind: 'limit', until: nextLocalMidnight(input.now) }
  if (input.limitedUntil !== undefined) return { kind: 'usage', percent: 100, label: '', until: input.limitedUntil }
  // A Claude reading that could not be refreshed still holds up to a reset it knows: usage only rises until then.
  const lost = input.usage?.vendor === 'claude' && input.usage.state === 'unavailable'
  if (input.usage && (input.usage.state === 'ok' || lost)) {
    const over = currentWindows(input.usage, input.now)
      .filter((w) => w.usedPercent >= input.limits.usagePercent && (!lost || w.resetsAt !== null))
      .sort((a, b) => b.usedPercent - a.usedPercent)[0]
    if (over) return { kind: 'usage', percent: Math.round(over.usedPercent), label: over.label, until: over.resetsAt }
  }
  return null
}

export type BotWakeDecision =
  /** Nothing is kept for it. */
  | { kind: 'nothing' }
  /** It is stopped (see BotStop); what is kept stays, for when it may. */
  | { kind: 'stopped'; stop: BotStop }
  /** What is kept waits for more until then. */
  | { kind: 'gather'; until: number }
  /** Its work conversation is at a turn: after it. */
  | { kind: 'busy' }
  /** Give it what is kept, now. */
  | { kind: 'now' }

/**
 * Whether to wake a bot now. What comes in waits BOT_GATHER_MS from the first of it (BOT_GATHER_SLOW_MS
 * once half of today's wakes are used; BOT_GATHER_URGENT_MS from what the person asked for), and then
 * the end of the turn its work conversation is at.
 * Not while it is paused, its wakes for today are used or its agent's plan is past its limit.
 */
export function botWakeDecision(input: BotWakeInput): BotWakeDecision {
  if (input.firstAt === null) return { kind: 'nothing' }
  const stop = botStop(input)
  if (stop) return { kind: 'stopped', stop }
  const gather = input.wakes * 2 >= input.allowed ? (input.gather?.slow ?? BOT_GATHER_SLOW_MS) : (input.gather?.first ?? BOT_GATHER_MS)
  const urgent = input.urgentAt != null ? input.urgentAt + Math.min(BOT_GATHER_URGENT_MS, gather) : Infinity
  const until = Math.min(input.firstAt + gather, urgent)
  if (input.now < until) return { kind: 'gather', until }
  if (input.busy) return { kind: 'busy' }
  return { kind: 'now' }
}

const clip = (text: string, max: number) => ([...text].length > max ? `${[...text].slice(0, max).join('')}…` : text)

function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** A name on one line: a task named after its prompt can have line breaks. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')

/** Where an entry came from, on one line. */
function entryHead(e: BotInboxEntry): string {
  const who = e.from ? `"${oneLine(e.fromTitle ?? e.from)}" (session ${oneLine(e.from)})` : ''
  if (e.kind === 'report') return `Report from ${who}`
  if (e.kind === 'mail') return `Message from ${who}`
  if (e.kind === 'schedule') return `Scheduled task "${oneLine(e.fromTitle ?? '')}"`
  if (e.kind === 'pull-request') return 'News of a pull request you watch'
  return `Item #${e.item ?? '?'}`
}

/**
 * What is kept for a bot held by its agent's usage limit, with one entry for each scheduled task:
 * the same prompt for several days is given once, as its newest run. Says which runs that leaves out.
 */
export function newestOfEachTask(inbox: readonly BotInboxEntry[]): { inbox: BotInboxEntry[]; left: { taskId: string; at: number }[] } {
  const newest = new Map<string, BotInboxEntry>()
  const keyOf = (e: BotInboxEntry) => (e.run ? `${e.run.taskId}\n${e.text}` : null)
  // Stopped in an earlier one, some of it may be done already: that is still said.
  for (const e of inbox) {
    const key = keyOf(e)
    if (key !== null) newest.set(key, { ...e, ...(newest.get(key)?.limited !== undefined ? { limited: Math.max(newest.get(key)!.limited!, e.limited ?? 0) } : {}) })
  }
  const left = inbox.flatMap((e) => (e.run && newest.get(keyOf(e)!)!.run !== e.run ? [e.run] : []))
  if (!left.length) return { inbox: [...inbox], left }
  return { inbox: inbox.flatMap((e) => (!e.run ? [e] : newest.get(keyOf(e)!)!.run === e.run ? [newest.get(keyOf(e)!)!] : [])), left }
}

/**
 * What a bot's work conversation is given when it wakes: what came in, oldest first, each with
 * where it came from, and which of it that is. Long words are cut; past BOT_WAKE_TEXT_MAX the rest
 * is left for its next wake, and counted. It starts "[Oyakata:", so it is never taken for the
 * person's own words.
 */
export function botWakeMessage(entries: readonly BotInboxEntry[]): { text: string; given: BotInboxEntry[] } {
  const sorted = [...entries].sort((a, b) => a.at - b.at)
  const parts: string[] = []
  let length = 0
  let left = 0
  for (const [i, e] of sorted.entries()) {
    // Its words are indented under its head.
    const part = `${i + 1}. ${entryHead(e)}, ${clock(e.at)}${e.limited !== undefined ? ' (stopped by the usage limit)' : ''}:\n   ${clip(e.text.trim(), BOT_ENTRY_TEXT_MAX).replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/g, '\n   ')}`
    if (length + part.length > BOT_WAKE_TEXT_MAX && parts.length > 0) {
      left = sorted.length - i
      break
    }
    parts.push(part)
    length += part.length
  }
  const given = sorted.slice(0, parts.length)
  const head = given.length === 1 ? 'One thing came in for you while you were away.' : `${given.length} things came in for you while you were away, oldest first.`
  const tail = left > 0 ? `\n\n${left} more came in; you are given them next time.` : ''
  const again = given.some((e) => e.limited !== undefined) ? ' The usage limit stopped you at what is marked so below: some of it may be done already, so look before you do it again.' : ''
  return { text: `[Oyakata: for you, as a bot] ${head}${again} Deal with them, keep your items up to date (\`oyakata item\`), and stop when there is nothing more to do.\n\n${parts.join('\n\n')}${tail}`, given }
}

/** One thing a bot was woken with, as its chat shows it: what brought it, and the words. */
export interface BotWakeShown {
  kind: BotInboxEntry['kind']
  /** The scheduled task, or the session it came from, by name; or the item's number. */
  name?: string
  text: string
}

const WAKE_HEAD = /^\[Oyakata: for you, as a bot\] [^\n]*\n\n(?=1\. )/
const WAKE_TAIL = /\n\n\d+ more came in; you are given them next time\.$/
const WAKE_PART = /^(\d+)\. (.*), \d\d:\d\d(?: \(stopped by the usage limit\))?:\n([\s\S]*)$/
/** The heads {@link entryHead} writes. */
const WAKE_SOURCES: readonly [RegExp, BotInboxEntry['kind']][] = [
  [/^Scheduled task "(.*)"$/, 'schedule'],
  [/^Report from (?:"(.*)" \(session [^)]*\))?$/, 'report'],
  [/^Message from (?:"(.*)" \(session [^)]*\))?$/, 'mail'],
  [/^News of a pull request you watch$/, 'pull-request'],
  [/^Item #(.*)$/, 'item'],
]

/** The reverse of {@link botWakeMessage}, for the chat to show. Null for anything else. */
export function parseBotWake(text: string): BotWakeShown[] | null {
  const head = WAKE_HEAD.exec(text)
  if (!head) return null
  const shown: BotWakeShown[] = []
  for (const part of text.slice(head[0].length).replace(WAKE_TAIL, '').split(/\n\n(?=\d+\. )/)) {
    const [, number, from, words] = WAKE_PART.exec(part) ?? []
    const source = WAKE_SOURCES.find(([pattern]) => from !== undefined && pattern.test(from))
    // What came in is indented under its head, so words in it never read as a head of their own. Where
    // that does not hold, nothing is taken apart.
    if (!source || words === undefined || Number(number) !== shown.length + 1 || !words.split('\n').every((line) => line.startsWith('   '))) return null
    const name = source[0].exec(from!)![1]
    shown.push({ kind: source[1], ...(name ? { name } : {}), text: words.replace(/^ {3}/gm, '') })
  }
  return shown
}

/** Whether a bot's work conversation is replaced by a new one before it wakes: on a new day, or once it has read too much. */
export function botWorkConversationStale(startedAt: number, now: number, contextTokens: number | undefined): boolean {
  return startOfLocalDay(startedAt) !== startOfLocalDay(now) || (contextTokens ?? 0) > BOT_WORK_TOKENS_MAX
}

/**
 * Whether a bot's work conversation is shown to the person (in Your turn, and on the phone): only
 * while it asks their permission. Its finished turns are the bot's.
 */
export function botWorkShown(status: SessionStatus | undefined): boolean {
  return status === 'needs-approval'
}

/** An item in progress, none of whose sessions has been at work for this long, has gone quiet. */
export const ITEM_QUIET_ACTIVE_MS = 2 * 60 * 60_000
/** A waiting item with no time to look again has gone quiet after this long. */
export const ITEM_QUIET_WAITING_MS = 3 * 24 * 60 * 60_000

/** What is known of a session an item links to. */
export interface ItemSessionNow {
  working: boolean
  /** When it was last at work. */
  lastActiveAt?: number
}

export interface QuietItem {
  item: Item
  /** The same while the item stays as it is: its owner is told once. */
  key: string
  text: string
}

/**
 * Open items that have gone quiet: in progress with none of its sessions at work for
 * ITEM_QUIET_ACTIVE_MS (nor the item changed), or waiting past its time to look again (without one,
 * ITEM_QUIET_WAITING_MS after its last change). Not those already told of (`told`, by key).
 */
export function quietItems(items: readonly Item[], now: number, sessionNow: (id: string) => ItemSessionNow | undefined, told: ReadonlySet<string>): QuietItem[] {
  const out: QuietItem[] = []
  for (const item of items) {
    const key = `${item.n}:${item.updatedAt}`
    if (told.has(key)) continue
    if (item.state === 'active') {
      const linked = item.links.sessions.map(sessionNow)
      if (linked.some((s) => s?.working)) continue
      const last = Math.max(item.updatedAt, ...linked.map((s) => s?.lastActiveAt ?? 0))
      if (now - last < ITEM_QUIET_ACTIVE_MS) continue
      out.push({ item, key, text: `"${item.title}" is in progress, but none of its sessions has been at work for ${Math.floor((now - last) / 3_600_000)} hours. Look at it (\`oyakata item show ${item.n}\`): go on with it, say what it waits for, or close it.` })
    } else if (item.state === 'waiting') {
      const until = item.waitingFor?.until
      if (until !== undefined ? now < until : now - item.updatedAt < ITEM_QUIET_WAITING_MS) continue
      const what = item.waitingFor?.text ? ` for ${item.waitingFor.text}` : ''
      out.push({ item, key, text: `"${item.title}" has been waiting${what}${until !== undefined ? ', and its time to look again has come' : ' for 3 days'}. Look at it (\`oyakata item show ${item.n}\`).` })
    }
  }
  return out
}

/** A suggestion taken up, as it is known once its bot was given it: by its item and when it was taken up. */
export const owedKey = (item: Pick<Item, 'n' | 'owed'>): string => `${item.n}:${item.owed}`

/**
 * The suggestions of a bot's own that the person took up and it has not been given (`given`: the
 * keys of those it has, should the item not say so yet), as what came in for it.
 */
export function owedToBot(items: readonly Item[], botId: string, given: ReadonlySet<string>): (BotInboxEntry & { item: number })[] {
  return items.flatMap((item) =>
    item.owed === undefined || isClosed(item) || item.owner === 'person' || !('bot' in item.owner) || item.owner.bot !== botId || given.has(owedKey(item))
      ? []
      : [{ at: item.owed, kind: 'item' as const, item: item.n, text: item.moved
        ? `The person moved item ${item.n} "${item.title}" to you. It is yours now: read it (\`oyakata item show ${item.n}\`: its links, log and any open question) and take it on.\n${item.goal ?? item.title}`
        : `The person took up your suggestion, item ${item.n} "${item.title}". Do it now:\n${item.goal ?? item.title}` }],
  )
}

/** The bot an item belongs to, if a bot owns it. */
export function itemBot(item: Pick<Item, 'owner'>, bots: readonly Pick<Bot, 'id'>[]): string | null {
  const owner = item.owner
  return owner !== 'person' && 'bot' in owner && bots.some((b) => b.id === owner.bot) ? owner.bot : null
}
