// Bots waking by themselves (see botWakes.ts in packages/core). What comes in for a bot from the
// other sessions (reports of the sessions its conversations started, messages sent to them) and its
// items gone quiet are kept here, in bot-wakes.json, and given to its work conversation together
// when the core says so; with what it used of the day's wakes, the extra the person gave, and its
// failed wakes in a row (a turn it was given that failed is one too). The person's own words go straight to the conversation with them, as before.

import { join } from 'node:path'
import {
  atRest,
  BOT_EXTRA_WAKES,
  BOT_GATHER_MS,
  BOT_GATHER_SLOW_MS,
  BOT_FAILURES_TO_PAUSE,
  BOT_LOOK_FAILURES_TO_STOP,
  botStop,
  botWakeDecision,
  botWakeMessage,
  botWorkConversationStale,
  itemBot,
  limitHasRoom,
  limitWaitNow,
  localDayKey,
  cleanBotLookAround,
  lookAroundDue,
  memoryTidyHour,
  newestOfEachTask,
  nextLookAt,
  owedKey,
  owedToBot,
  parseLimitWait,
  quietItems,
  wakesAllowedToday,
  wakesToday,
  type Bot,
  type BotLookAround,
  type BotInboxEntry,
  type ClaudeStreamEvent,
  type ContextUsage,
  type Item,
  type LimitWait,
  type SessionStatus,
  type VendorUsage,
} from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace.ts'
import { isTestRun } from './hiddenRun.ts'
import { LIMIT_UNSAID_MS } from './limitUnsaid.ts'
import type { BotWakeInfo } from '../shared/api'

interface BotKept {
  inbox: BotInboxEntry[]
  /** When it woke by itself, these two days. */
  wakes: number[]
  /** Wakes the person gave for one day. */
  extra?: { day: string; wakes: number }
  /** Wakes that failed in a row. */
  failures: number
  /** When its work conversation started. */
  workStartedAt?: number
  /** Why its last wake failed, while it is paused for it; when it was paused for it, and whether the person has seen that in Your turn. */
  failed?: string
  failedAt?: number
  failedSeen?: true
  /** It is paused as its agent's usage limit stopped the same work twice. */
  failedAtLimit?: true
  /** Its agent's usage limit stopped its last turn: what that was given is kept again, till the limit is lifted (as for a chat, see limitWait.ts in core). */
  limit?: LimitWait
  /** With `limit`: a turn of the person's in its work conversation was stopped since, which goes on as any chat does. */
  limitTheirs?: true
  /** When it last looked around. */
  lookedAt?: number
  /** When its memory was last tidied (or looked at to be: too short to be worth it). */
  tidiedAt?: number
  /** Looks that failed in a row. */
  lookFailures?: number
  /** Why its last look failed, while it does not look for that; when it stopped, and whether the person has seen that in Your turn. */
  lookFailed?: string
  lookFailedAt?: number
  lookFailedSeen?: true
  /** What it looked at when it stopped, for its settings to open with when it is turned on again. */
  lookWas?: BotLookAround
}

interface BotTurn {
  botId: string
  /** What it was given. */
  given: BotInboxEntry[]
  /** Given before the time its limit was to reset, as the usage read since showed room. */
  early: boolean
  /** What of it was kept again, a usage limit having stopped it. */
  back?: BotInboxEntry[]
}

export interface BotWakeParts {
  bots(): Bot[]
  /** Whether the computer has a network: without one, no bot is woken, nor looks around, as its turn could only fail. */
  online?(): boolean
  status(sessionId: string): SessionStatus | undefined
  session(sessionId: string): { title: string; archived?: boolean; lastActiveAt?: number } | undefined
  context(sessionId: string): ContextUsage | undefined
  usage(bot: Bot): VendorUsage | undefined
  items(): readonly Item[]
  /** The bots were given the suggestions taken up in these items. */
  itemsGiven(numbers: readonly number[]): void
  /** A new id for a session. */
  newSessionId(): string
  /** Types `text` into a work conversation that runs, only if it is at rest now (as a message from another session): whether it went. */
  send(sessionId: string, text: string): Promise<boolean>
  /** What is typed into a session is not the person's: its turn is not theirs to be told of. */
  delegate(sessionId: string): void
  /** Starts the bot's work conversation (`work.sessionId`, made first when new) and gives it `text` once ready: whether it went. */
  start(bot: Bot, work: { sessionId: string; isNew: boolean; previous?: string }, text: string): Promise<{ ok: true; sent: boolean } | { ok: false; error: string; inUse?: true }>
  /** Whether a work conversation is not to be replaced now, whatever its status: it is shown in a pane, or a message is on its way into it. */
  inUse(sessionId: string): boolean
  setWorkSession(botId: string, sessionId: string): void
  pause(botId: string): void
  /** The turn that was given this run of a scheduled task failed. */
  runFailed?(run: { taskId: string; at: number }, why: string): void
  /** How a run stands with its agent's usage limit (see botRunAtLimit in main/scheduledTasks.ts). */
  runAtLimit?(run: { taskId: string; at: number }, status: 'limited' | 'completed' | 'skipped-limit'): void
  /** Has the bot look around once (main/lookAround.ts): false when it did not run, the error when the look failed, null when it was cut short (the app going, the bot removed: neither a failure nor a success), else true. */
  look(bot: Bot): Promise<boolean | string | null>
  /** Tidies the bot's memory once (main/memoryTidy.ts): false when it did not run, null when it was cut short, else true. */
  tidy?(bot: Bot): Promise<boolean | null>
  /** The bot stops looking around (its other wakes go on). */
  stopLooking(botId: string): void
  changed(): void
}

/** The most kept for a bot: past it, the oldest go. */
const INBOX_MAX = 300
/** How often each bot is looked at. */
const TICK_MS = 30_000
/** How often the items are looked at for ones gone quiet. */
const QUIET_LOOK_MS = 5 * 60_000
/** A tidy of a bot's memory may run at any hour (OYAKATA_TEST_TIDY_ANY_HOUR, in a hidden run only). */
const testTidyAnyHour = isTestRun() && process.env.OYAKATA_TEST_TIDY_ANY_HOUR === '1'
const ALL_HOURS = Array.from({ length: 24 }, (_, h) => h)

/** A check waits this long instead of minutes (OYAKATA_TEST_BOT_GATHER_MS, in a hidden run only). */
const testGather = isTestRun() && Number(process.env.OYAKATA_TEST_BOT_GATHER_MS) > 0 ? Number(process.env.OYAKATA_TEST_BOT_GATHER_MS) : 0
const gatherTimes = testGather ? { first: testGather, slow: testGather * 3 } : undefined

let file = ''
let parts: BotWakeParts | null = null
let kept = new Map<string, BotKept>()
let told = new Set<string>()
/** The suggestions taken up that bots were given (owedKey), in case their items could not be saved as given. */
let given = new Set<string>()
const waking = new Set<string>()
const looking = new Set<string>()
const tidying = new Set<string>()
/** Each bot's last work conversation while a new one is made ready in its place: still the bot's, as it goes on if it is in use. */
const replacing = new Map<string, string>()
/**
 * The turns the bots were given and have not ended, by work conversation, oldest first. One whose
 * end is not heard (the app closed meanwhile, the agent stopped) counts neither way.
 */
const turns = new Map<string, BotTurn[]>()
/** The work conversations whose agent last said its usage limit is reached, and what it said of it. */
const limited = new Map<string, Pick<LimitWait, 'window'> & { resetsAt?: number }>()
let lastQuietLook = 0
let timer: ReturnType<typeof setInterval> | undefined
/** For the soonest time what is kept for a bot has waited enough. */
let soon: ReturnType<typeof setTimeout> | undefined
/** The app is going: nothing more is woken. */
let stopped = false

function load(): void {
  kept = new Map()
  told = new Set()
  given = new Set()
  let raw: unknown
  try {
    raw = readJsonKeepingUnreadable(file)
  } catch {
    return
  }
  const r = (raw && typeof raw === 'object' ? raw : {}) as { bots?: Record<string, unknown>; told?: unknown; given?: unknown }
  for (const [id, v] of Object.entries(r.bots ?? {})) {
    const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const inbox = Array.isArray(b.inbox) ? b.inbox.filter(isEntry) : []
    const wakes = Array.isArray(b.wakes) ? b.wakes.filter((w): w is number => typeof w === 'number') : []
    const extra = b.extra as { day?: unknown; wakes?: unknown } | undefined
    kept.set(id, {
      inbox,
      wakes,
      ...(extra && typeof extra.day === 'string' && typeof extra.wakes === 'number' ? { extra: { day: extra.day, wakes: extra.wakes } } : {}),
      failures: typeof b.failures === 'number' ? b.failures : 0,
      ...(typeof b.workStartedAt === 'number' ? { workStartedAt: b.workStartedAt } : {}),
      ...(typeof b.failed === 'string' ? { failed: b.failed } : {}),
      // Paused by an earlier version, which kept no time: as from now, so Your turn has it.
      ...(typeof b.failed === 'string' ? { failedAt: typeof b.failedAt === 'number' ? b.failedAt : Date.now() } : {}),
      ...(typeof b.failed === 'string' && b.failedSeen === true ? { failedSeen: true as const } : {}),
      ...(typeof b.failed === 'string' && b.failedAtLimit === true ? { failedAtLimit: true as const } : {}),
      ...(parseLimitWait(b.limit) ? { limit: parseLimitWait(b.limit)!, ...(b.limitTheirs === true ? { limitTheirs: true as const } : {}) } : {}),
      ...(typeof b.lookedAt === 'number' ? { lookedAt: b.lookedAt } : {}),
      ...(typeof b.tidiedAt === 'number' ? { tidiedAt: b.tidiedAt } : {}),
      ...(typeof b.lookFailures === 'number' && b.lookFailures > 0 ? { lookFailures: b.lookFailures } : {}),
      ...(typeof b.lookFailed === 'string' ? { lookFailed: b.lookFailed, lookFailedAt: typeof b.lookFailedAt === 'number' ? b.lookFailedAt : Date.now() } : {}),
      ...(typeof b.lookFailed === 'string' && b.lookFailedSeen === true ? { lookFailedSeen: true as const } : {}),
      ...(typeof b.lookFailed === 'string' && cleanBotLookAround(b.lookWas) ? { lookWas: cleanBotLookAround(b.lookWas)! } : {}),
    })
  }
  if (Array.isArray(r.given)) for (const k of r.given) if (typeof k === 'string') given.add(k)
  if (Array.isArray(r.told)) for (const k of r.told) if (typeof k === 'string') told.add(k)
}

function isEntry(v: unknown): v is BotInboxEntry {
  const e = v as Partial<BotInboxEntry> | null
  return !!e && typeof e.at === 'number' && (e.kind === 'report' || e.kind === 'mail' || e.kind === 'item' || e.kind === 'schedule' || e.kind === 'pull-request') && typeof e.text === 'string'
}

function save(): void {
  if (!file) return
  const day = Date.now() - 2 * 24 * 3_600_000
  const bots: Record<string, BotKept> = {}
  for (const [id, k] of kept) bots[id] = { ...k, wakes: k.wakes.filter((w) => w >= day) }
  try {
    writeFileInPlaceSync(file, JSON.stringify({ version: 1, bots, told: [...told].slice(-500), given: [...given].slice(-500) }))
  } catch (err) {
    console.warn('Oyakata could not keep what came in for the bots:', err)
  }
}

const owedTo = (botId: string) => owedToBot(parts?.items() ?? [], botId, given)

function keptOf(botId: string): BotKept {
  let k = kept.get(botId)
  if (!k) {
    k = { inbox: [], wakes: [], failures: 0 }
    kept.set(botId, k)
  }
  return k
}

/** Reads what was kept in `dataDir`, and looks at the bots from now on. */
export function startBotWakes(dataDir: string, p: BotWakeParts): void {
  file = join(dataDir, 'bot-wakes.json')
  parts = p
  load()
  // Given before the app went, their items not saved as such then.
  p.itemsGiven(p.items().filter((i) => i.owed !== undefined && given.has(owedKey(i))).map((i) => i.n))
  clearInterval(timer)
  timer = setInterval(() => void tick(), testGather ? Math.min(TICK_MS, testGather) : TICK_MS)
  timer.unref?.()
}

/** Stops looking (the app going). */
export function stopBotWakes(): void {
  stopped = true
  clearInterval(timer)
  clearTimeout(soon)
  timer = undefined
}

/** A bot removed: what was kept for it goes. */
export function botWakesRemoved(botId: string): void {
  if (kept.delete(botId)) save()
}

/**
 * Something for the session `to` from another session (a report, or a message): kept for the bot
 * when `to` is one of its conversations, and not from one of them. Says for which bot, or null when
 * it is not one (it goes to the session as before).
 */
export function botTakes(to: string, entry: Omit<BotInboxEntry, 'at'>): Bot | null {
  const bot = botKeepingFor(to, entry.from)
  if (bot) tellBot(bot.id, entry)
  return bot
}

/** Keeps something for a bot, to be given with the rest; nothing when there is no such bot (removed). */
export function tellBot(botId: string, entry: Omit<BotInboxEntry, 'at'>): boolean {
  if (!parts?.bots().some((b) => b.id === botId)) return false
  const k = keptOf(botId)
  k.inbox = [...k.inbox, { ...entry, at: Date.now() }].slice(-INBOX_MAX)
  save()
  parts?.changed()
  void tick()
  return true
}

/** The bot a session is a conversation of: the one with the person, its work conversation, or the last of these while a new one is made ready. */
function botOf(sessionId: string): Bot | undefined {
  return parts?.bots().find((b) => b.homeSessionId === sessionId || b.workSessionId === sessionId || replacing.get(b.id) === sessionId)
}

/**
 * Who is told what a session asked to be told of another: the bot, when the session is one of its
 * conversations (the one that asked may have been replaced by then), else the session itself.
 */
export function toldFor(sessionId: string): string {
  return botOf(sessionId)?.id ?? sessionId
}

/**
 * The person took up a suggestion: its bot is given it with what else is kept for it. It is the
 * item that says the bot is owed it (Item.owed), not an entry kept here: so it is saved with the
 * taking up, and however much comes in meanwhile does not push it out.
 */
export function suggestionTakenUp(): void {
  parts?.changed()
  void tick()
}

/** The bot that keeps what `from` sends to `to` (one of its conversations), whether it runs or not; null when it goes as before. */
export function botKeepingFor(to: string, from: string | undefined): Bot | null {
  const bot = botOf(to)
  return !bot || (from && botOf(from)?.id === bot.id) ? null : bot
}

/** What a session that sent a bot a message is told. */
export function botTakenReply(bot: Bot): string {
  const info = botWakeInfo(bot)
  const head = `Kept for the bot "${bot.name}": it is given what comes in for it together`
  if (info.stop?.kind === 'paused') return `${head}, once the person unpauses it`
  if (info.stop?.kind === 'limit') return `${head}, tomorrow (it has used its wakes for today)`
  if (info.stop?.kind === 'usage') return `${head}, once its agent's usage is below its limit again`
  if (stopped) return `${head}, once the app is open again`
  const slow = info.wakes * 2 >= info.allowed
  const minutes = Math.max(1, Math.round((slow ? (gatherTimes?.slow ?? BOT_GATHER_SLOW_MS) : (gatherTimes?.first ?? BOT_GATHER_MS)) / 60_000))
  return `${head}, within about ${minutes} minute${minutes === 1 ? '' : 's'}`
}

/** What a bot's row says of it: why it does not wake by itself, and how much is kept for it. */
export function botWakeInfo(bot: Bot, now = Date.now()): BotWakeInfo {
  const k = kept.get(bot.id)
  const wakes = wakesToday(k?.wakes ?? [], now)
  const allowed = wakesAllowedToday(bot.limits, k?.extra, now)
  const stop = botStop({ now, wakes, allowed, limits: bot.limits, paused: !!bot.paused, usage: parts?.usage(bot), ...limitOf(bot, k, now) })
  const failed = bot.paused && k?.failed ? { failed: k.failed, ...(k.failedAt !== undefined ? { failedAt: k.failedAt } : {}), ...(k.failedSeen ? { failedSeen: true } : {}), ...(k.failedAtLimit ? { failedAtLimit: true } : {}) } : {}
  const lookStopped = !bot.lookAround && k?.lookFailed ? { lookFailed: k.lookFailed, ...(k.lookFailedAt !== undefined ? { lookFailedAt: k.lookFailedAt } : {}), ...(k.lookFailedSeen ? { lookFailedSeen: true } : {}), ...(k.lookWas ? { lookWas: k.lookWas } : {}) } : {}
  const nextLook = bot.vendor === 'claude' ? nextLookAt(bot.lookAround, k?.lookedAt, now) : undefined
  // From when it is given: what stops that turn is the bot's.
  const goesOn = (k?.limit && !k.limitTheirs) || (bot.workSessionId && turns.has(bot.workSessionId))
  return { stop, ...(goesOn ? { goesOnAtLimit: true } : {}), ...failed, ...lookStopped, ...(nextLook !== undefined ? { nextLookAt: nextLook } : {}), kept: (k?.inbox.length ?? 0) + owedTo(bot.id).length, wakes, allowed }
}

/** The person kept the bot paused after its wakes failed (`at`: when, as Your turn showed it): it leaves Your turn. */
export function botFailureSeen(botId: string, at: number): void {
  const k = kept.get(botId)
  if (!k?.failed || k.failedAt !== at) return
  k.failedSeen = true
  save()
  parts?.changed()
}

/** Whether the pause its failed wakes made at `at` is still the one there, and not kept paused since (in another window, say). */
export function botFailurePauseIs(botId: string, at: number): boolean {
  const k = kept.get(botId)
  return !!k?.failed && k.failedAt === at && !k.failedSeen
}

/** The person unpaused the bot: its failed wakes count from none again, now (not only at the next look). */
export function botUnpaused(botId: string): void {
  const k = kept.get(botId)
  if (!k || (!k.failures && !k.failed)) return
  letGoOfFailures(k)
  save()
  parts?.changed()
}

/** The person has it go on: its failed wakes, and the turns a usage limit stopped, count from none. */
function letGoOfFailures(k: BotKept): void {
  k.failures = 0
  delete k.failed
  delete k.failedAt
  delete k.failedSeen
  delete k.failedAtLimit
  k.inbox = k.inbox.map((e) => (e.limited ? { ...e, limited: 0 } : e))
}

/** "Allow 10 more today": more wakes for today. */
export function allowMoreWakesToday(botId: string): void {
  const k = keptOf(botId)
  const day = localDayKey(Date.now())
  k.extra = { day, wakes: (k.extra?.day === day ? k.extra.wakes : 0) + BOT_EXTRA_WAKES }
  save()
  parts?.changed()
  void tick()
}

/** What the stream of a chat says: how a turn a bot was given ended. */
export function botTurnEvent(sessionId: string, event: ClaudeStreamEvent): void {
  if (event.kind === 'rate-limit') {
    if (event.status === 'rejected') limited.set(sessionId, { ...(event.window ? { window: event.window } : {}), ...(event.resetsAt ? { resetsAt: event.resetsAt } : {}) })
    else limited.delete(sessionId)
  } else if (event.kind === 'message-start' || event.kind === 'sign-in-failed') limited.delete(sessionId)
  else if (event.kind === 'turn-end') {
    const atLimit = event.limited === true || limited.has(sessionId)
    turnEnded(sessionId, turns.get(sessionId)?.shift(), event.interrupted ? null : event.isError && atLimit ? 'limit' : !event.isError, event.error)
  }
}

/** The same of one in a terminal, by its agent's hooks. A turn stopped there has none, so the newest is the one that ended. */
export function botTurnHook(sessionId: string, event: { name: string; error?: string }): void {
  if (event.name !== 'Stop' && event.name !== 'StopFailure') return
  const turn = turns.get(sessionId)?.at(-1)
  turns.delete(sessionId)
  turnEnded(sessionId, turn, event.name === 'Stop' ? true : event.error === 'rate_limit' ? 'limit' : false, event.error)
}

/** `went`: whether it went through; null when it counts neither way (the person stopped it), 'limit' when its agent's usage limit stopped it: nor does that, and what it was given is kept for when the limit is lifted. */
function turnEnded(sessionId: string, turn: BotTurn | undefined, went: boolean | 'limit' | null, error?: string): void {
  if (turns.get(sessionId)?.length === 0) turns.delete(sessionId)
  if (went === 'limit' && !turn && !stopped) {
    const its = parts?.bots().find((b) => b.workSessionId === sessionId)
    const theirs = its && kept.get(its.id)
    if (!theirs?.limit || theirs.limitTheirs) return
    theirs.limitTheirs = true
    save()
    parts?.changed()
    return
  }
  if (!turn || stopped) return
  // Its work conversation is at what the bot was given no more (see goesOnAtLimit).
  if (went === null) return parts?.changed()
  const k = kept.get(turn.botId)
  const runs = turn.given.flatMap((e) => (e.run ? [e.run] : []))
  if (went === 'limit') {
    const bot = parts?.bots().find((b) => b.id === turn.botId)
    if (k && bot) keepForLimit(bot, k, turn, limited.get(sessionId), Date.now())
    return
  }
  if (went) {
    for (const run of runs) parts?.runAtLimit?.(run, 'completed')
    if (k?.failures) {
      k.failures = 0
      save()
    }
    parts?.changed()
    return
  }
  const why = error || 'The turn failed'
  for (const run of runs) parts?.runFailed?.(run, why)
  const bot = parts?.bots().find((b) => b.id === turn.botId)
  if (!k || !bot) return
  countFailure(bot, k, why, Date.now())
  save()
  parts?.changed()
}

/**
 * Its agent's usage limit stopped a turn: what it was given is kept again, and given once the limit
 * is lifted. The same work stopped twice (not counting a try before the reset) pauses the bot, and
 * Your turn asks the person: it would go on being stopped.
 */
function keepForLimit(bot: Bot, k: BotKept, turn: BotTurn, said: { window?: string; resetsAt?: number } | undefined, now: number): void {
  const twice = !turn.early && turn.given.some((e) => (e.limited ?? 0) > 0)
  turn.back = turn.given.map((e) => ({ ...e, limited: (e.limited ?? 0) + (turn.early ? 0 : 1) }))
  const all = [...turn.back, ...k.inbox]
  k.inbox = all.slice(-INBOX_MAX)
  const dropped = all.slice(0, -INBOX_MAX)
  delete k.limitTheirs
  k.limit = { resetsAt: said?.resetsAt ?? now + LIMIT_UNSAID_MS, stoppedAt: now, ...(said?.window ? { window: said.window } : {}), ...(turn.early ? { refusedEarly: true as const } : {}) }
  for (const e of turn.back) if (e.run) parts?.runAtLimit?.(e.run, dropped.includes(e) ? 'skipped-limit' : 'limited')
  if (twice && !bot.paused) {
    k.failed = 'The usage limit stopped the same work twice.'
    k.failedAt = now
    k.failedAtLimit = true
    delete k.failedSeen
    parts?.pause(bot.id)
  }
  save()
  parts?.changed()
}

/** Until when the usage limit that stopped the bot's last turn holds, by what a chat that goes on by itself goes by; nothing once it is lifted. */
function limitOf(bot: Bot, k: BotKept | undefined, now: number): { limitedUntil?: number } {
  if (!k?.limit) return {}
  const usage = parts?.usage(bot)
  return limitWaitNow(k.limit, now, limitHasRoom(k.limit, { vendor: bot.vendor }, usage ? [usage] : [])) === 'wait' ? { limitedUntil: k.limit.resetsAt } : {}
}

/** A wake failed, or the turn it gave the bot. After BOT_FAILURES_TO_PAUSE in a row the bot is paused, and Your turn says why. */
function countFailure(bot: Bot, k: BotKept, why: string, now: number): void {
  k.failures += 1
  // Paused by the person already: it stays theirs.
  if (k.failures < BOT_FAILURES_TO_PAUSE || bot.paused) return
  k.failed = why
  k.failedAt = now
  delete k.failedSeen
  delete k.failedAtLimit
  parts?.pause(bot.id)
}

/** A session's status changed: a bot waiting for its work conversation's turn to end may wake now. */
export function botWakesStatusChanged(sessionId: string, status: SessionStatus): void {
  // Its agent stopped: what it was at has no end to hear.
  if (status === 'exited') {
    turns.delete(sessionId)
    limited.delete(sessionId)
  }
  if (status === 'working' || !parts?.bots().some((b) => b.workSessionId === sessionId)) return
  void tick()
}

function lookForQuietItems(now: number): void {
  if (!parts || now - lastQuietLook < QUIET_LOOK_MS) return
  lastQuietLook = now
  const p = parts
  const bots = p.bots()
  const owned = p.items().filter((i) => itemBot(i, bots) !== null)
  const found = quietItems(owned, now, (id) => {
    const s = p.session(id)
    if (!s) return undefined
    return { working: p.status(id) === 'working', ...(s.lastActiveAt !== undefined ? { lastActiveAt: s.lastActiveAt } : {}) }
  }, told)
  if (found.length === 0) return
  for (const q of found) {
    told.add(q.key)
    const botId = itemBot(q.item, bots)!
    const k = keptOf(botId)
    k.inbox = [...k.inbox, { at: now, kind: 'item' as const, item: q.item.n, text: q.text }].slice(-INBOX_MAX)
  }
  save()
  p.changed()
}

/** Looks at each bot: wakes those the core says to. */
export async function tick(now = Date.now()): Promise<void> {
  const p = parts
  if (!p || stopped) return
  lookForQuietItems(now)
  // Kept as it came in, till a look that finds one (the timer goes on).
  if (p.online?.() === false) return
  let next = Infinity
  for (const bot of p.bots()) {
    const k = kept.get(bot.id)
    // Unpaused by the person since its wakes failed: they count again from none.
    if (k?.failed && !bot.paused) {
      letGoOfFailures(k)
      save()
    }
    lookAroundIfDue(bot, now)
    tidyIfDue(bot, now)
    // Read again: a look begun just now has taken one of its wakes.
    const owed = owedTo(bot.id)
    const kNow = owed.length ? keptOf(bot.id) : kept.get(bot.id)
    if (!kNow || kNow.inbox.length + owed.length === 0 || waking.has(bot.id)) continue
    // What the person asked for, or a schedule says is due now.
    const urgent = [...owed, ...kNow.inbox.filter((e) => e.kind === 'schedule' || e.kind === 'pull-request')]
    const decision = botWakeDecision({
      now,
      firstAt: Math.min(...[...kNow.inbox, ...owed].map((e) => e.at)),
      // What the person asked for (an item taken up from its suggestion) does not wait as long.
      ...(urgent.length ? { urgentAt: Math.min(...urgent.map((e) => e.at)) } : {}),
      wakes: wakesToday(kNow.wakes, now),
      allowed: wakesAllowedToday(bot.limits, kNow.extra, now),
      limits: bot.limits,
      paused: !!bot.paused,
      usage: p.usage(bot),
      ...limitOf(bot, kNow, now),
      // At a turn, or waiting for the person (a permission asked): after it.
      busy: !!bot.workSessionId && isBusy(p.status(bot.workSessionId)),
      ...(gatherTimes ? { gather: gatherTimes } : {}),
    })
    if (decision.kind === 'stopped' && decision.stop.kind === 'usage') onlyNewestRuns(kNow)
    if (decision.kind === 'now') void wake(bot, kNow, now)
    if (decision.kind === 'gather') next = Math.min(next, decision.until)
  }
  // Woken as soon as it has waited enough, not at the next look.
  clearTimeout(soon)
  if (next !== Infinity) {
    soon = setTimeout(() => void tick(), Math.max(0, next - Date.now()) + 50)
    soon.unref?.()
  }
}

/** While its agent's usage limit holds a bot, a scheduled task that comes due again takes the place of its run before. */
function onlyNewestRuns(k: BotKept): void {
  const { inbox, left } = newestOfEachTask(k.inbox)
  if (!left.length) return
  k.inbox = inbox
  save()
  for (const run of left) parts?.runAtLimit?.(run, 'skipped-limit')
  parts?.changed()
}

/**
 * At an hour the bot looks around (Claude Code only, for now), and nothing stops its wakes: it looks
 * once in that hour. A look counts as a wake, as its agent's usage counts toward the limit: the wake
 * is taken, and kept, before it starts (a wake starting already is waited for), so the two cannot
 * pass the limit together, and a look cut short by the app going still counts.
 */
function lookAroundIfDue(bot: Bot, now: number): void {
  const p = parts
  if (!p || stopped || !bot.lookAround || bot.vendor !== 'claude' || looking.has(bot.id) || waking.has(bot.id)) return
  const k = kept.get(bot.id)
  if (!lookAroundDue(bot.lookAround, k?.lookedAt, now)) return
  const wakes = wakesToday(k?.wakes ?? [], now)
  if (botStop({ now, wakes, allowed: wakesAllowedToday(bot.limits, k?.extra, now), limits: bot.limits, paused: !!bot.paused, usage: p.usage(bot), ...limitOf(bot, k, now) })) return
  const mine = keptOf(bot.id)
  mine.lookedAt = now
  mine.wakes = [...mine.wakes, now]
  looking.add(bot.id)
  save()
  p.changed()
  void p
    .look(bot)
    .then((ran) => {
      if (ran === null) return
      if (typeof ran === 'string') return lookFailed(bot.id, ran)
      if (ran) return lookWorked(bot.id)
      // It did not run after all (its agent changed, say): the wake is given back.
      if (!stopped) {
        const at = mine.wakes.lastIndexOf(now)
        if (at >= 0) mine.wakes = [...mine.wakes.slice(0, at), ...mine.wakes.slice(at + 1)]
        save()
        p.changed()
      }
    })
    .catch((err) => console.warn('Oyakata: a bot could not look around:', err))
    .finally(() => looking.delete(bot.id))
}

/**
 * In the small hours, once a day, a bot's memory is tidied (Claude Code only, for now). It counts as a
 * wake, as its agent's usage counts toward the limit, taken and kept before it starts, as a look's is;
 * given back when it did not run (a memory too short to be worth it is looked at once a day, no more).
 */
function tidyIfDue(bot: Bot, now: number): void {
  const p = parts
  if (!p?.tidy || stopped || bot.vendor !== 'claude' || tidying.has(bot.id) || looking.has(bot.id) || waking.has(bot.id)) return
  const k = kept.get(bot.id)
  if (!memoryTidyHour(now, k?.tidiedAt, testTidyAnyHour ? ALL_HOURS : undefined)) return
  const wakes = wakesToday(k?.wakes ?? [], now)
  if (botStop({ now, wakes, allowed: wakesAllowedToday(bot.limits, k?.extra, now), limits: bot.limits, paused: !!bot.paused, usage: p.usage(bot), ...limitOf(bot, k, now) })) return
  const mine = keptOf(bot.id)
  mine.tidiedAt = now
  mine.wakes = [...mine.wakes, now]
  tidying.add(bot.id)
  save()
  p.changed()
  void p
    .tidy(bot)
    .then((ran) => {
      if (ran !== false || stopped) return
      const at = mine.wakes.lastIndexOf(now)
      if (at >= 0) mine.wakes = [...mine.wakes.slice(0, at), ...mine.wakes.slice(at + 1)]
      save()
      p.changed()
    })
    .catch((err) => console.warn('Oyakata: a bot could not tidy its memory:', err))
    .finally(() => tidying.delete(bot.id))
}

/** A look went through: the failed ones in a row count from none again. */
function lookWorked(botId: string): void {
  const k = kept.get(botId)
  if (!k?.lookFailures) return
  delete k.lookFailures
  save()
}

/** A look failed. After BOT_LOOK_FAILURES_TO_STOP in a row the bot stops looking around, and Your turn says why once. */
function lookFailed(botId: string, why: string): void {
  if (stopped) return
  const k = keptOf(botId)
  k.lookFailures = (k.lookFailures ?? 0) + 1
  if (k.lookFailures >= BOT_LOOK_FAILURES_TO_STOP) {
    delete k.lookFailures
    k.lookFailed = why
    k.lookFailedAt = Date.now()
    delete k.lookFailedSeen
    const was = parts?.bots().find((b) => b.id === botId)?.lookAround
    if (was) k.lookWas = was
    parts?.stopLooking(botId)
  }
  save()
  parts?.changed()
}

/** The person kept looking around off after its looks failed (`at`: when, as Your turn showed it): it leaves Your turn. */
export function lookFailureSeen(botId: string, at: number): void {
  const k = kept.get(botId)
  if (!k?.lookFailed || k.lookFailedAt !== at) return
  k.lookFailedSeen = true
  save()
  parts?.changed()
}

/** The person turned looking around on again: its failed looks count from none, and Your turn forgets the stop. */
export function lookAroundTurnedOn(botId: string): void {
  const k = kept.get(botId)
  if (!k || (!k.lookFailures && !k.lookFailed)) return
  delete k.lookFailures
  delete k.lookFailed
  delete k.lookFailedAt
  delete k.lookFailedSeen
  delete k.lookWas
  save()
  parts?.changed()
}

/** Whether a work conversation is not to be replaced now (see BotWakeParts.inUse). */
export function botWorkInUse(sessionId: string): boolean {
  return parts?.inUse(sessionId) ?? false
}

/** A work conversation that runs and is not at rest: it is not given more until it is. */
function isBusy(status: SessionStatus | undefined): boolean {
  return status !== undefined && status !== 'not-started' && status !== 'exited' && !atRest(status)
}

async function wake(bot: Bot, k: BotKept, now: number): Promise<void> {
  const p = parts
  if (!p || stopped) return
  waking.add(bot.id)
  const owed = owedTo(bot.id)
  const message = botWakeMessage([...k.inbox, ...owed])
  /** Lets go of the turn noted for it, unless it went. */
  let notGiven: (() => void) | undefined
  const limit = k.limit
  const limitTheirs = k.limitTheirs
  try {
    const was = bot.workSessionId ? p.session(bot.workSessionId) : undefined
    // Replaced, the last one is stopped: not while something it started goes on in the background, or a
    // message is on its way into it, which would end with it; nor taken from a pane it is shown in.
    const last = bot.workSessionId
    const stale = !last || !was || was.archived === true || (p.status(last) !== 'background' && !p.inUse(last) && botWorkConversationStale(k.workStartedAt ?? 0, now, p.context(last)?.used))
    let sessionId = bot.workSessionId ?? ''
    if (stale) {
      // Its id is the bot's before the conversation starts, so it starts as the bot's (its role, its permissions).
      sessionId = p.newSessionId()
      if (last) replacing.set(bot.id, last)
      p.setWorkSession(bot.id, sessionId)
    }
    const status = p.status(sessionId)
    const start = stale || status === undefined || status === 'not-started' || status === 'exited'
    p.delegate(sessionId)
    // Noted before it goes: a turn that fails at once may end before it is known to have gone.
    const turn: BotTurn = { botId: bot.id, given: message.given, early: !!limit && now < limit.resetsAt }
    turns.set(sessionId, [...(turns.get(sessionId) ?? []), turn])
    // One this turn meets is noted anew.
    delete k.limit
    delete k.limitTheirs
    notGiven = () => {
      const left = (turns.get(sessionId) ?? []).filter((x) => x !== turn)
      if (left.length) turns.set(sessionId, left)
      else turns.delete(sessionId)
      // It was kept all along.
      if (turn.back) k.inbox = k.inbox.filter((e) => !turn.back!.includes(e))
      if (limit && !k.limit) {
        k.limit = limit
        if (limitTheirs) k.limitTheirs = true
      }
    }
    let gave: typeof owed = []
    let result: Awaited<ReturnType<BotWakeParts['start']>>
    if (start) {
      result = await p.start(bot, { sessionId, isNew: stale, ...(stale && last && was && !was.archived ? { previous: last } : {}) }, message.text)
      // The new one was not made: the last one, as it was, stays the bot's (or it would go on running, no bot's).
      if (!result.ok && stale && last && was && !was.archived && (result.inUse || !p.session(sessionId))) p.setWorkSession(bot.id, last)
      // The last one came to be in use meanwhile: given later, not a failure.
      if (!result.ok && result.inUse) return
    } else {
      // It runs: typed in only if it is at rest now. Not now (it started a turn, or asks the person): later, not a failure.
      if (!(await p.send(sessionId, message.text))) return
      result = { ok: true, sent: true }
    }
    // It went, even if the app is going since: kept as given, or the next start would give it again.
    if (result.ok && result.sent) {
      notGiven = undefined
      if (stale) k.workStartedAt = now
      k.inbox = k.inbox.filter((e) => !message.given.includes(e))
      gave = owed.filter((e) => message.given.includes(e))
      for (const e of gave) given.add(owedKey({ n: e.item, owed: e.at }))
      k.wakes = [...k.wakes, now]
    } else {
      if (stopped) return
      countFailure(bot, k, result.ok ? 'What came in could not be given to its work conversation.' : result.error, now)
    }
    save()
    if (gave.length) p.itemsGiven(gave.map((e) => e.item))
    if (!stopped) p.changed()
  } finally {
    notGiven?.()
    replacing.delete(bot.id)
    waking.delete(bot.id)
  }
}
