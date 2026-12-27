// Subscription usage: how much of each vendor's limit has been used, and when
// it resets. Pure functions only; the desktop app does the reading.
//
// - Claude Code gives `rate_limits` to the status line command (Pro, Max and
//   other subscriptions, from Claude Code 2.1.80). Oyakata adds a status line
//   for its own sessions that forwards the payload and then runs the user's
//   own status line, so the terminal looks the same as before.
// - Codex answers `account/rateLimits/read` through `codex app-server`.
// - GitHub Copilot answers `account.getQuota` through `copilot --headless --stdio`.

import { accountKey } from './accounts.ts'
import type { VendorId } from './index.ts'

export interface UsageWindow {
  /** A short name: "5h", "Week", "Day". */
  label: string
  /** 0 to 100. */
  usedPercent: number
  /** When the window resets, in milliseconds since the epoch. */
  resetsAt: number | null
  /** When it was read, on a window with no reset time carried into a later reading (see keepClaudeWindows). */
  readAt?: number
}

export type UsageState =
  /** Read; see `windows`. */
  | 'ok'
  /** The CLI says nobody is signed in. */
  | 'signed-out'
  /** Signed in, but the vendor reports no limits (an API key, for example). */
  | 'no-limits'
  /** Nothing read yet (Claude: no session has replied since Oyakata started reading). */
  | 'waiting'
  /** The reading failed. */
  | 'unavailable'

export interface VendorUsage {
  vendor: VendorId
  /** The folder of the account this is of (see accounts.ts); without it, the agent's usual one. */
  account?: string
  state: UsageState
  windows: UsageWindow[]
  /** The plan name the vendor reports, such as "Pro". */
  plan?: string
  /** When this was read, in milliseconds since the epoch. */
  readAt: number
  /** A failed refresh has its own time for retry limits. The retained values keep their original readAt. */
  failedAt?: number
  detail?: string
  /** Codex: the resets of its limits this account holds, when it holds any. */
  resetCredits?: ResetCredits
}

/** Resets of a vendor's limits an account holds, to use when the person chooses. */
export interface ResetCredits {
  /** How many are left: at least 1. */
  available: number
  /** When the first of them to end ends, in milliseconds since the epoch; null when none is known to end. */
  expiresAt: number | null
}

/** What came of using a reset, as Codex says it. */
export type ResetCreditOutcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed'

export function staleUsage(previous: VendorUsage, failedAt: number, detail: string): VendorUsage {
  return { ...previous, state: 'unavailable', failedAt, detail }
}

/** One name for each account's usage: an agent's usual account, or one of its others. */
export const usageKey = (vendor: VendorId, account?: string): string => (account ? `${vendor}\n${accountKey(account)}` : vendor)

/** Usage at or above this share gets a warning mark. */
export const USAGE_WARN_PERCENT = 80
export const USAGE_HIGH_PERCENT = 95

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const clampPercent = (v: number) => Math.min(100, Math.max(0, v))

/** Seconds, milliseconds or an ISO date, to milliseconds. */
function toMillis(v: unknown): number | null {
  const n = finite(v)
  if (n !== null) return n > 1e12 ? n : n * 1000
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    return Number.isNaN(t) ? null : t
  }
  return null
}

/** A window's name from its length in minutes. */
export function windowLabel(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return 'Limit'
  if (minutes === 10080) return 'Week'
  if (minutes === 1440) return 'Day'
  if (minutes % 1440 === 0) return `${minutes / 1440}d`
  if (minutes % 60 === 0) return `${minutes / 60}h`
  return `${minutes}m`
}

const CLAUDE_WINDOWS: [key: string, label: string][] = [
  ['five_hour', '5h'],
  ['seven_day', 'Week'],
]

/**
 * Reads the usage in a Claude Code status line payload. Returns null when the
 * payload has no `rate_limits` (not a subscription, or an older Claude Code).
 */
export function parseClaudeStatusLineUsage(payload: unknown, readAt: number): VendorUsage | null {
  if (!payload || typeof payload !== 'object') return null
  const limits = (payload as { rate_limits?: unknown }).rate_limits
  if (!limits || typeof limits !== 'object') return null
  const windows: UsageWindow[] = []
  for (const [key, label] of CLAUDE_WINDOWS) {
    const w = (limits as Record<string, unknown>)[key]
    if (!w || typeof w !== 'object') continue
    const raw = w as { used_percentage?: unknown; utilization?: unknown; resets_at?: unknown }
    const used = finite(raw.used_percentage) ?? finite(raw.utilization)
    if (used === null) continue
    windows.push({ label, usedPercent: clampPercent(used), resetsAt: toMillis(raw.resets_at) })
  }
  if (windows.length === 0) return null
  return { vendor: 'claude', state: 'ok', windows, readAt }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** How far the wall clock of `zone` is ahead of UTC at `at`, in milliseconds; null for a zone not known. */
function zoneOffset(zone: string, at: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(at))
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at / 1000) * 1000
  } catch {
    return null
  }
}

/** The next occurrence on this date, or its last one if past. Null for a time skipped by the clock. */
function zoneTime(zone: string | undefined, now: number, year: number, month: number, day: number, hour: number, minute: number): number | null {
  const wall = Date.UTC(year, month, day, hour, minute)
  if (!zone) return wall
  // A clock set back shows the same time twice. Try the offsets on both sides of the
  // change, checking each against the clock at that instant.
  const dayMs = 86_400_000
  const before = zoneOffset(zone, wall - dayMs)
  const after = zoneOffset(zone, wall + dayMs)
  if (before === null || after === null) return null
  if (before === after) return wall - before
  let last: number | null = null
  for (const offset of [before, after]) {
    const at = wall - offset
    if (zoneOffset(zone, at) !== offset) continue
    if (at > now) return at
    last = at
  }
  return last
}

/**
 * A reset time as Claude Code prints it: "Dec 12, 11am (Asia/Tokyo)", "Dec 12, 11:30pm (UTC)" or
 * "3pm (Asia/Tokyo)", and with its year when that is not this one: "Jan 2, 2027, 11am (Asia/Tokyo)".
 * One with no year that is already past is read as the next year's; one with no date is today, or
 * tomorrow when past. Null when it cannot be read.
 */
export function parseClaudeResetTime(text: string, now: number): number | null {
  const m = /^(?:([A-Za-z]{3})[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?(?:,| at)? )?(\d{1,2})(?::(\d{2}))?\s*([ap]m)(?:\s*\(([^)]+)\))?$/i.exec(text.trim())
  if (!m) return null
  const hour12 = Number(m[4])
  if (hour12 < 1 || hour12 > 12) return null
  const hour = (hour12 % 12) + (m[6]!.toLowerCase() === 'pm' ? 12 : 0)
  const minute = m[5] ? Number(m[5]) : 0
  const zone = m[7]?.trim()
  const offset = zone ? zoneOffset(zone, now) : 0
  if (offset === null) return null
  // The date it is now where the reset is told.
  const today = new Date(now + offset)
  if (m[1]) {
    const month = MONTHS.indexOf(m[1].toLowerCase())
    if (month < 0) return null
    const day = Number(m[2])
    if (m[3]) return zoneTime(zone, now, Number(m[3]), month, day, hour, minute)
    const at = zoneTime(zone, now, today.getUTCFullYear(), month, day, hour, minute)
    return at === null || at > now ? at : zoneTime(zone, now, today.getUTCFullYear() + 1, month, day, hour, minute)
  }
  const at = zoneTime(zone, now, today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), hour, minute)
  // If the clock skipped this time today, only look at tomorrow once the jump has happened.
  if (at === null && today.getUTCHours() * 60 + today.getUTCMinutes() < hour * 60 + minute) return null
  // Tomorrow at the same time of day, which is not 24 hours later when the clocks change between.
  return at !== null && at > now ? at : zoneTime(zone, now, today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1, hour, minute)
}

/**
 * The usage lines of `claude -p "/usage"`: "Current week (all models): 16% used · day 7 of 7 · resets
 * Dec 12, 11am (Asia/Tokyo)". Every "Current <what> [(<which>)]: N% used" line becomes a window, named
 * as the status line names it where it has a name (`5h`, `Week`) and otherwise by the line itself
 * (`Fable · Week`). What follows (advice on what used it, paths of the user's files) is not read.
 * Null when no line is found (not on a subscription, signed out, or a changed wording).
 */
export function parseClaudeUsageText(output: string, readAt: number): VendorUsage | null {
  const windows: UsageWindow[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = /^Current ([^:(]+?)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used\b(.*)$/.exec(line.trim())
    if (!m) continue
    const what = m[1]!.trim()
    const which = m[2]?.trim()
    const span = /^week$/i.test(what) ? 'Week' : /^(?:session|5[ -]?hours?)$/i.test(what) ? '5h' : what
    const group = which && !/^all models?$/i.test(which) ? which.slice(0, 40) : null
    const label = group ? `${group} · ${span}` : span
    if (windows.some((w) => w.label === label)) continue
    const reset = m[4]!.split('·').map((part) => part.trim()).find((part) => part.startsWith('resets '))
    windows.push({ label, usedPercent: clampPercent(Number(m[3])), resetsAt: reset ? parseClaudeResetTime(reset.slice(7), readAt) : null })
  }
  return windows.length ? { vendor: 'claude', state: 'ok', windows, readAt } : null
}

/** How long a window with no reset time is carried after it was read: the 5 hour window its own length, the others a day. */
const unresetKeptMs = (label: string): number => (label === '5h' ? 5 : 24) * 3600_000

/**
 * A new Claude reading with the windows of the last one that it does not name (the status line has no
 * model's week, `/usage` may leave out the 5 hour window), except those whose reset has passed, and
 * those with no reset time that were read too long ago. A window it names with no reset time has the
 * one said before while that is to come, unless less of it is used than then: it was reset since.
 */
export function keepClaudeWindows(fresh: UsageWindow[], old: VendorUsage | undefined, now: number): UsageWindow[] {
  if (old?.state !== 'ok' && old?.state !== 'unavailable') return fresh
  const kept = old.windows
    .filter((w) => !fresh.some((x) => x.label === w.label))
    .map((w) => (w.resetsAt === null ? { ...w, readAt: w.readAt ?? old.readAt } : w))
    .filter((w) => (w.resetsAt === null ? now - w.readAt! <= unresetKeptMs(w.label) : w.resetsAt > now))
  const named = fresh.map((w) => {
    const before = w.resetsAt === null ? old.windows.find((x) => x.label === w.label) : undefined
    return before?.resetsAt && before.resetsAt > now && w.usedPercent >= before.usedPercent ? { ...w, resetsAt: before.resetsAt } : w
  })
  return [...named, ...kept]
}

/**
 * Whether a Claude reading is to be marked as not current after `/usage` could not be read: no
 * session's status line has said usage lately either (`spokeAt`, as in claudeReadingIsNew).
 */
export function claudeReadingLost(current: VendorUsage | undefined, now: number, spokeAt: number): boolean {
  return current?.state === 'ok' && current.windows.length > 0 && now - Math.max(spokeAt, current.readAt) > CLAUDE_READING_FRESH_MS
}

/** How long a Claude reading counts as current, when another session's first status line differs from it. */
export const CLAUDE_READING_FRESH_MS = 10 * 60_000

/**
 * Whether a status line's usage is news. A session's status line keeps running with the numbers of its
 * last API reply, so a session idle since before a reset repeats the old numbers (95% after the week
 * was reset to 0). Numbers a session repeats unchanged say nothing new. The first a session says since
 * the app started cannot be told from a repeat: a reading that some session said within the last
 * minutes (`spokeAt`; 0 after a start, when the saved reading's time counts) stays.
 */
export function claudeReadingIsNew(
  current: VendorUsage | undefined,
  sessionLast: UsageWindow[] | undefined,
  next: UsageWindow[],
  now: number,
  spokeAt: number,
): boolean {
  const same = (a: UsageWindow[], b: UsageWindow[]) => JSON.stringify(a) === JSON.stringify(b)
  if (sessionLast) return !same(sessionLast, next)
  if (!current || current.state !== 'ok') return true
  return same(current.windows, next) || now - Math.max(spokeAt, current.readAt) > CLAUDE_READING_FRESH_MS
}

/** Plan names Codex reports, as people know them. */
function codexPlanName(plan: unknown): string | undefined {
  if (typeof plan !== 'string' || !plan) return undefined
  const known: Record<string, string> = { free: 'Free', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' }
  return known[plan.toLowerCase()] ?? plan
}

/**
 * Reads the answer to Codex's `account/rateLimits/read`. `account` is the
 * answer to `account/read`, used to tell a signed-out CLI (null when unknown).
 */
export function parseCodexRateLimits(result: unknown, account: unknown, readAt: number): VendorUsage {
  const acc = account && typeof account === 'object' ? (account as { account?: unknown }).account : undefined
  if (account !== null && acc === null) return { vendor: 'codex', state: 'signed-out', windows: [], readAt }
  // The caller passes null for an RPC error. An API key has no subscription limits to read.
  if (result === null && !(acc && typeof acc === 'object' && 'type' in acc && acc.type === 'apiKey')) {
    return { vendor: 'codex', state: 'unavailable', windows: [], readAt }
  }
  const r = result && typeof result === 'object' ? (result as { rateLimits?: unknown }).rateLimits : undefined
  if (!r || typeof r !== 'object') return { vendor: 'codex', state: 'no-limits', windows: [], readAt }
  const limits = r as { primary?: unknown; secondary?: unknown; planType?: unknown }
  const windows: UsageWindow[] = []
  for (const w of [limits.primary, limits.secondary]) {
    if (!w || typeof w !== 'object') continue
    const raw = w as { usedPercent?: unknown; windowDurationMins?: unknown; resetsAt?: unknown }
    const used = finite(raw.usedPercent)
    if (used === null) continue
    windows.push({ label: windowLabel(finite(raw.windowDurationMins)), usedPercent: clampPercent(used), resetsAt: toMillis(raw.resetsAt) })
  }
  const accPlan = acc && typeof acc === 'object' ? (acc as { planType?: unknown }).planType : undefined
  const plan = codexPlanName(limits.planType ?? accPlan)
  const credits = codexResetCredits((result as { rateLimitResetCredits?: unknown }).rateLimitResetCredits)
  return { vendor: 'codex', state: windows.length ? 'ok' : 'no-limits', windows, readAt, ...(plan ? { plan } : {}), ...(credits ? { resetCredits: credits } : {}) }
}

/** The resets in Codex's `rateLimitResetCredits`, or undefined when it holds none (or says nothing of them). */
export function codexResetCredits(summary: unknown): ResetCredits | undefined {
  if (!summary || typeof summary !== 'object') return undefined
  const s = summary as { availableCount?: unknown; credits?: unknown }
  const count = typeof s.availableCount === 'string' && /^\d+$/.test(s.availableCount) ? Number(s.availableCount) : finite(s.availableCount)
  if (count === null || count < 1) return undefined
  // The list may be cut short, or left out: the first to end is of those it names.
  const ends = (Array.isArray(s.credits) ? s.credits : []).flatMap((c: unknown) => {
    if (!c || typeof c !== 'object') return []
    const credit = c as { status?: unknown; expiresAt?: unknown }
    if (credit.status !== undefined && credit.status !== 'available') return []
    const at = toMillis(credit.expiresAt)
    return at === null ? [] : [at]
  })
  return { available: Math.floor(count), expiresAt: ends.length ? Math.min(...ends) : null }
}

/**
 * Who Codex says is signed in, from its answers to `account/rateLimits/read` (`accountId`) and
 * `account/read` (`userId`, the account's `email`), as one string to compare; null when it names
 * nobody, and one cannot be told from another.
 */
export function codexAccountOf(limits: unknown, signIn: unknown): string | null {
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const accountId = text(limits && typeof limits === 'object' ? (limits as { accountId?: unknown }).accountId : undefined)
  const s = signIn && typeof signIn === 'object' ? (signIn as { userId?: unknown; account?: unknown }) : {}
  const userId = text(s.userId)
  const email = text(s.account && typeof s.account === 'object' ? (s.account as { email?: unknown }).email : undefined)
  return accountId || userId || email ? JSON.stringify([accountId, userId, email]) : null
}

/** Codex's answer to `account/rateLimitResetCredit/consume`, or null when it is not one it is known to give. */
export function parseResetCreditOutcome(result: unknown): ResetCreditOutcome | null {
  const outcome = result && typeof result === 'object' ? (result as { outcome?: unknown }).outcome : undefined
  return outcome === 'reset' || outcome === 'nothingToReset' || outcome === 'noCredit' || outcome === 'alreadyRedeemed' ? outcome : null
}

/**
 * Whether a reset is offered for a reading: Codex's, read now (not a stale one), with a reset left and
 * a window used up. Only then, so nobody spends one with room left.
 */
export function offersReset(usage: VendorUsage | undefined, now: number): boolean {
  if (!usage || usage.vendor !== 'codex' || usage.state !== 'ok' || !usage.resetCredits) return false
  return currentWindows(usage, now).some((w) => w.usedPercent >= 100)
}

/**
 * The plan's name as `claude auth status --text` words it ("Login method: Claude Ultra account"),
 * or undefined. No other line of the answer is read: they name the account.
 */
export function parseClaudePlanText(output: string): string | undefined {
  return /^Login method:[ \t]*Claude ([\w+][\w+ .-]{0,38}?) account\s*$/m.exec(output)?.[1]
}

/**
 * Claude Code's plan, from the two fields of its sign-in record that name it ("max" and
 * "default_claude_max_20x"), for when Claude Code does not word it itself (parseClaudePlanText).
 * Nothing else of the record is read.
 */
export function claudePlanName(subscriptionType: unknown, rateLimitTier: unknown): string | undefined {
  if (typeof subscriptionType !== 'string' || !subscriptionType) return undefined
  const type = subscriptionType.toLowerCase()
  const tier = typeof rateLimitTier === 'string' ? rateLimitTier.toLowerCase() : ''
  if (type === 'max') {
    // The larger of the two tiers of this kind has a name of its own.
    return /max_20x/.test(tier) ? 'Ultra' : 'Max'
  }
  const known: Record<string, string> = { pro: 'Pro', free: 'Free', team: 'Team', enterprise: 'Enterprise' }
  return known[type] ?? subscriptionType
}

/** A group of Antigravity's models as the bar names it ("Claude and GPT models" is "Claude/GPT"); null for a name not usable. */
function agyGroupName(name: string): string | null {
  const short = name.replace(/\s+models?$/i, '').replace(/\s+and\s+/gi, '/').trim()
  return short && short.length <= 60 ? short : null
}

/** Quota from the CLI's print-mode /usage envelope. Ignore unrelated output and unmetered buckets. */
export function parseAgyUsage(output: string, readAt: number): VendorUsage {
  const base = { vendor: 'antigravity' as const, windows: [], readAt }
  const json = output.trim()
  const candidates = [json, ...json.split(/\r?\n/).filter((line) => line.trimStart().startsWith('{'))]
  for (const candidate of candidates) {
    let payload: { status?: unknown; command?: { name?: unknown; data?: { groups?: unknown } } } | null
    try {
      payload = JSON.parse(candidate)
    } catch {
      continue
    }
    const command = payload?.command
    const groups = command?.data?.groups
    if (payload?.status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(groups)) continue
    const windows: UsageWindow[] = []
    for (const group of groups) {
      if (typeof group?.name !== 'string' || !Array.isArray(group.buckets)) continue
      const name = agyGroupName(group.name)
      if (!name) continue
      for (const bucket of group.buckets) {
        const left = finite(bucket?.remaining_fraction)
        if (bucket?.disabled === true || left === null || left < 0 || left > 1) continue
        const span = bucket.window === 'weekly' ? 'Week' : bucket.window === '5h' ? '5h' : null
        const label = `${name} · ${span}`
        if (!span || windows.some((window) => window.label === label)) continue
        const reset = toMillis(bucket.reset_time)
        windows.push({ label, usedPercent: (1 - left) * 100, resetsAt: reset !== null && reset > 0 ? reset : null })
      }
    }
    return { ...base, state: windows.length ? 'ok' : 'no-limits', windows }
  }
  const signedOut = /not (logged|signed) in|unauthenticated|(?:log|sign)[ -]?in (?:first|required)|please (?:log|sign) in/i.test(output)
  return { ...base, state: signedOut ? 'signed-out' : 'unavailable' }
}

/**
 * Quota from the words an Antigravity chat answers `/usage` with: under "### Quota", a line in bold
 * for each group of models and, below it, one for each of its limits ("Weekly Limit Remaining: 99%
 * (resets 2026-12-23 16:02 JST)", in this computer's own time). The limits' names come from its
 * servers, so one that is not known gives null, as an answer with no quota does: the CLI's own
 * report (parseAgyUsage), which says what each limit is, is asked for then.
 */
export function parseAgyUsageText(text: string, readAt: number): VendorUsage | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const start = lines.findIndex((line) => /^#+ *Quota$/i.test(line))
  if (start < 0) return null
  const windows: UsageWindow[] = []
  let group: string | null = null
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break
    const named = /^[-*] \*\*(.+)\*\*$/.exec(line)
    if (named) {
      group = agyGroupName(named[1]!)
      continue
    }
    const limit = /^[-*] (Weekly|Five Hour|5[- ]Hour) Limit Remaining: (\d{1,3}(?:\.\d+)?)%(?: \(resets (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)[^)]*\))?$/i.exec(line)
    if (!group || !limit) return null
    const label = `${group} · ${/^weekly$/i.test(limit[1]!) ? 'Week' : '5h'}`
    if (windows.some((window) => window.label === label)) continue
    const [year, month, day, hour, minute] = limit.slice(3).map(Number)
    // A limit not used yet says it resets in 1970: no time is known.
    const resetsAt = year && year > 2000 ? new Date(year, month! - 1, day, hour, minute).getTime() : null
    windows.push({ label, usedPercent: clampPercent(100 - Number(limit[2])), resetsAt })
  }
  return windows.length ? { vendor: 'antigravity', state: 'ok', windows, readAt } : null
}

/** A sum of money as Grok's billing gives it, `{ val: "12.5" }` or a number. */
const money = (v: unknown): number | null => finite(v) ?? (v && typeof v === 'object' ? finite(Number((v as { val?: unknown }).val)) : null)

/**
 * Reads Grok's billing (what Grok Build itself shows of its use): the share of the week's
 * credits used and when the period ends, the month's spending against its limit, and the plan.
 * The answer may hold them under `config` or at its top.
 */
export function parseGrokBilling(answer: unknown, readAt: number): VendorUsage {
  const top = answer && typeof answer === 'object' ? (answer as Record<string, unknown>) : {}
  const c = (top.config && typeof top.config === 'object' ? top.config : top) as Record<string, unknown>
  const windows: UsageWindow[] = []
  const period = c.currentPeriod && typeof c.currentPeriod === 'object' ? (c.currentPeriod as Record<string, unknown>) : {}
  // Nothing used yet, it leaves the share out: a period running with nothing spent is none used.
  const spent = money(c.onDemandUsed)
  const week = finite(c.creditUsagePercent) ?? (toMillis(period.end) !== null && (spent === null || spent === 0) ? 0 : null)
  const span = typeof period.type === 'string' && !/week/i.test(period.type) ? 'Limit' : 'Week'
  if (week !== null) windows.push({ label: span, usedPercent: clampPercent(week), resetsAt: toMillis(period.end ?? c.billingPeriodEnd) })
  const used = money(c.used)
  const limit = money(c.monthlyLimit)
  if (used !== null && limit !== null && limit > 0) windows.push({ label: 'Month', usedPercent: clampPercent((used / limit) * 100), resetsAt: toMillis(c.billingPeriodEnd) })
  const plan = typeof c.subscriptionTier === 'string' && c.subscriptionTier ? c.subscriptionTier : undefined
  return { vendor: 'grok', state: windows.length ? 'ok' : 'no-limits', windows, readAt, ...(plan ? { plan } : {}) }
}

/** The allowances of Copilot's month, the one its plans are sold by first. */
const COPILOT_ALLOWANCES = ['premium_interactions', 'chat'] as const

/**
 * Reads the Copilot CLI's answer to `account.getQuota`: one window, the month's. Newer versions list
 * `meters`; those before (and beside them) name `quotaSnapshots`. The window is the first allowance the
 * plan has of its own: premium requests, else chat (a free plan answers with no premium requests). One
 * without a limit is no share of anything, and one whose share is not said is not read as none used:
 * neither shows a number.
 */
export function parseCopilotQuota(answer: unknown, readAt: number): VendorUsage {
  const none = (state: UsageState): VendorUsage => ({ vendor: 'copilot', state, windows: [], readAt })
  const object = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
  const a = object(answer)
  const snapshots = object(a?.quotaSnapshots) ?? {}
  const meters = (Array.isArray(a?.meters) ? (a.meters as unknown[]) : []).map(object).filter((m) => m !== undefined)
  const isMonth = (m: Record<string, unknown>) => m.windowDuration === undefined || m.windowDuration === null || m.windowDuration === 'P1M'
  let unlimited = false
  for (const id of COPILOT_ALLOWANCES) {
    const old = object(snapshots[id])
    const meter = meters.find((m) => m.id === id && isMonth(m))
    if (!old && !meter) continue
    // Not part of the plan: nothing is allowed, or nothing is to be had though nothing was used.
    if (old && (old.entitlementRequests === 0 || (old.hasQuota === false && old.usedRequests === 0))) continue
    if (meter ? meter.unlimited === true : old?.isUnlimitedEntitlement === true || old?.entitlementRequests === -1) {
      unlimited = true
      continue
    }
    const left = finite(meter ? meter.percentRemaining : old?.remainingPercentage)
    if (left === null) return none('unavailable')
    // Not every allowance says when the month ends; they all end with it.
    const ends = toMillis(meter?.resetsAt) ?? toMillis(old?.resetDate) ?? Object.values(snapshots).reduce<number | null>((at, s) => at ?? toMillis(object(s)?.resetDate), null)
    return { vendor: 'copilot', state: 'ok', windows: [{ label: 'Month', usedPercent: clampPercent(100 - left), resetsAt: ends }], readAt }
  }
  return none(unlimited ? 'no-limits' : 'unavailable')
}

/**
 * The whole messages at the start of `buffer`, each under a `Content-Length` header, and what is left
 * for the next piece. Null when it is no such stream.
 */
export function takeFramedMessages(buffer: Uint8Array): { messages: unknown[]; rest: Uint8Array } | null {
  const text = new TextDecoder()
  const messages: unknown[] = []
  let rest = buffer
  for (;;) {
    // A header is short and ASCII: looked for in the first bytes only.
    const head = String.fromCharCode(...rest.subarray(0, 1024))
    const end = head.indexOf('\r\n\r\n')
    if (end < 0) return rest.length >= 1024 ? null : { messages, rest }
    const length = /^content-length: *(\d+)\s*$/im.exec(head.slice(0, end))?.[1]
    if (length === undefined) return null
    const from = end + 4
    if (rest.length < from + Number(length)) return { messages, rest }
    try {
      messages.push(JSON.parse(text.decode(rest.subarray(from, from + Number(length)))))
    } catch {
      return null
    }
    rest = rest.subarray(from + Number(length))
  }
}

/**
 * The windows as they stand now: a window whose reset time has passed is
 * dropped, since its old share no longer holds.
 */
export function currentWindows(usage: VendorUsage, now: number): UsageWindow[] {
  return usage.windows.filter((w) => w.resetsAt === null || w.resetsAt > now)
}

/** The fullest window right now, or null. */
export function fullestWindow(usage: VendorUsage, now: number): UsageWindow | null {
  let best: UsageWindow | null = null
  for (const w of currentWindows(usage, now)) if (!best || w.usedPercent > best.usedPercent) best = w
  return best
}

/**
 * What the bar shows of Antigravity: the fuller of the Gemini windows (week, 5h), which is what its
 * users mostly spend. The fullest window of the other groups (Claude/GPT) is added next to it only
 * once it is past normal, so a quiet one does not hide Gemini. With no Gemini window readable, the
 * fullest window of all, as for other vendors. The list that opens shows every window.
 */
export function antigravityBarWindows(usage: VendorUsage, now: number): UsageWindow[] {
  const all = currentWindows(usage, now)
  const isGemini = (w: UsageWindow) => w.label.startsWith('Gemini')
  const fullest = (list: UsageWindow[]) => list.reduce<UsageWindow | null>((best, w) => (!best || w.usedPercent > best.usedPercent ? w : best), null)
  const gemini = fullest(all.filter(isGemini))
  if (!gemini) return all.length ? [fullest(all)!] : []
  const other = fullest(all.filter((w) => !isGemini(w)))
  return other && usageLevel(other.usedPercent) !== 'normal' ? [gemini, other] : [gemini]
}

/**
 * How far the limit of an agent is used, for choosing who takes over from another: the fullest of the
 * windows that hold for all it does (one of a single model leaves the others), and for Antigravity what
 * the bar leads with. Null when it was not read, or no window holds now.
 */
export function usageForTakingOver(usage: VendorUsage | undefined, now: number): UsageWindow | null {
  if (usage?.state !== 'ok') return null
  if (usage.vendor === 'antigravity') return antigravityBarWindows(usage, now)[0] ?? null
  return fullestWindow({ ...usage, windows: usage.windows.filter((w) => !w.label.includes(' · ')) }, now)
}

export type UsageLevel = 'normal' | 'warn' | 'high'

export function usageLevel(percent: number): UsageLevel {
  if (percent >= USAGE_HIGH_PERCENT) return 'high'
  if (percent >= USAGE_WARN_PERCENT) return 'warn'
  return 'normal'
}

/**
 * How long a window lasts, from its short name (`5h`, `Week`, `Day`, `3d`, `90m`) or a prefixed
 * group label (`Gemini · Week`, `Claude/GPT · 5h`); null when the name says none (`Limit`, `Month`):
 * the share of it gone is not known then.
 */
export function windowLengthMs(label: string): number | null {
  const sep = label.lastIndexOf(' · ')
  const span = sep >= 0 ? label.slice(sep + 3) : label
  if (span === 'Week') return 7 * 24 * 3600_000
  if (span === 'Day') return 24 * 3600_000
  const m = /^(\d+)([dhm])$/.exec(span)
  if (!m) return null
  const n = Number(m[1])
  return n > 0 ? n * { d: 24 * 3600_000, h: 3600_000, m: 60_000 }[m[2] as 'd' | 'h' | 'm'] : null
}

/**
 * How much of a window has passed, 0 to 100 (a window began its length before it resets); null when its
 * length or its reset time is not known.
 */
export function windowElapsedPercent(window: Pick<UsageWindow, 'label' | 'resetsAt'>, now: number): number | null {
  const length = windowLengthMs(window.label)
  if (length === null || window.resetsAt === null) return null
  return Math.max(0, Math.min(100, ((now - (window.resetsAt - length)) / length) * 100))
}

/** "2d 4h", "3h 10m", "12m", "now". */
export function formatResetIn(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return ''
  const mins = Math.ceil((resetsAt - now) / 60_000)
  if (mins <= 0) return 'now'
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  return `${m}m`
}

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function formatAgo(at: number, now: number): string {
  const mins = Math.floor((now - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.floor(mins / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

/**
 * Vendors in the order the usage bar and list show them: the one with the
 * most sessions active in the last 7 days first, so a person's main agent leads. Equal
 * counts keep the order of `base`. (Ordering by how full a plan is would put
 * the cheapest plan first; a fixed order leaves an unused vendor on the left.)
 * Reads only what the state already holds: each session's vendor and last activity.
 */
export function orderVendorsByUse(sessions: { vendor: VendorId; createdAt: number; lastActiveAt?: number }[], now: number, base: readonly VendorId[]): VendorId[] {
  const since = now - 7 * 24 * 60 * 60 * 1000
  const count = (v: VendorId) => sessions.filter((s) => s.vendor === v && (s.lastActiveAt ?? s.createdAt) >= since).length
  const counts = new Map(base.map((v) => [v, count(v)]))
  return [...base].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
}

/** Checks a reading loaded from disk; anything malformed is dropped. */
export function parseVendorUsage(raw: unknown): VendorUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const u = raw as Partial<VendorUsage>
  if (typeof u.vendor !== 'string' || typeof u.state !== 'string' || !Array.isArray(u.windows)) return null
  const readAt = finite(u.readAt)
  if (readAt === null) return null
  const windows: UsageWindow[] = []
  for (const w of u.windows as unknown[]) {
    if (!w || typeof w !== 'object') continue
    const x = w as Partial<UsageWindow>
    const used = finite(x.usedPercent)
    if (typeof x.label !== 'string' || used === null) continue
    const windowReadAt = finite(x.readAt)
    windows.push({ label: x.label, usedPercent: clampPercent(used), resetsAt: finite(x.resetsAt), ...(windowReadAt !== null ? { readAt: windowReadAt } : {}) })
  }
  const states: UsageState[] = ['ok', 'signed-out', 'no-limits', 'waiting', 'unavailable']
  if (!states.includes(u.state as UsageState)) return null
  return {
    vendor: u.vendor as VendorId,
    ...(typeof u.account === 'string' && u.account ? { account: u.account } : {}),
    state: u.state as UsageState,
    windows,
    readAt,
    ...(u.state === 'unavailable' && finite(u.failedAt) !== null ? { failedAt: u.failedAt } : {}),
    ...(typeof u.plan === 'string' ? { plan: u.plan } : {}),
    ...loadedCredits(u.resetCredits),
  }
}

function loadedCredits(raw: unknown): { resetCredits?: ResetCredits } {
  if (!raw || typeof raw !== 'object') return {}
  const c = raw as Partial<ResetCredits>
  const available = finite(c.available)
  if (available === null || available < 1) return {}
  return { resetCredits: { available: Math.floor(available), expiresAt: finite(c.expiresAt) } }
}

// --- Claude Code status line -------------------------------------------------

/** The status line settings a user has, from the most important file to the least. */
export interface ClaudeStatusLine {
  type: 'command'
  command: string
  padding?: number
  [key: string]: unknown
}

/**
 * Picks the status line Claude Code would use from settings files, given from
 * the least important to the most (user, project, local). Unreadable files
 * and other kinds of status line are skipped.
 */
export function pickClaudeStatusLine(settingsTexts: (string | null)[]): ClaudeStatusLine | null {
  let picked: ClaudeStatusLine | null = null
  for (const text of settingsTexts) {
    if (!text) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    const s = parsed && typeof parsed === 'object' ? (parsed as { statusLine?: unknown }).statusLine : undefined
    if (s === undefined) continue
    if (s && typeof s === 'object' && (s as { type?: unknown }).type === 'command' && typeof (s as { command?: unknown }).command === 'string') {
      picked = s as ClaudeStatusLine
    } else {
      picked = null
    }
  }
  return picked
}

/** A path as a POSIX shell word. Claude Code runs status lines in a POSIX shell (Git Bash on Windows). */
function shWord(path: string): string {
  return `'${path.replace(/\\/g, '/').replace(/'/g, `'\\''`)}'`
}

export interface StatusLineRelay {
  /** The relay script, run by `sh`. */
  script: string
  /** The user's own status line command, kept in a file of its own, or null. */
  userScript: string | null
  /** The `statusLine` entry for the session's settings file. */
  statusLine: ClaudeStatusLine
  /** Given `files.config`: what to write there (readable by its user only), the address curl reads. */
  config?: string
}

/**
 * A status line for Oyakata's Claude Code sessions: it runs the user's own
 * status line on the payload, then forwards the payload to the app, which
 * reads the plan's usage and the session's model, effort, fast mode and
 * context from it. With no status line of the user's, it prints nothing, as
 * Claude Code shows none.
 */
export function claudeStatusLineRelay(
  endpoint: string,
  user: ClaudeStatusLine | null,
  files: { script: string; userScript: string; config?: string },
): StatusLineRelay | null {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/[\w/?=&.%-]*$/.test(endpoint)) return null
  const lines = ['#!/bin/sh', '# Written by Oyakata for one session; removed when the session ends.', 'payload=$(cat)']
  if (user) {
    lines.push(`if command -v bash >/dev/null 2>&1; then printf '%s' "$payload" | bash ${shWord(files.userScript)}; else printf '%s' "$payload" | sh ${shWord(files.userScript)}; fi`)
  }
  // After the user's line is printed. The app answers at once, and the timeouts keep a stuck app from holding the line up.
  lines.push(
    // The body is read from a file, not a pipe: a pipe whose writer is gone can leave curl waiting on its input for ever, past -m.
    `body=$(mktemp 2>/dev/null) || exit 0`,
    `printf '%s' "$payload" > "$body"`,
    // Given a config file, curl reads the address from there.
    `curl -s --connect-timeout 1 -m 2 -o /dev/null -X POST -H 'Content-Type: application/json' --data-binary @- ${files.config ? `-K ${shWord(files.config)}` : `'${endpoint}'`} < "$body" >/dev/null 2>&1`,
    `rm -f "$body"`,
    'exit 0',
    '',
  )
  const { command: _cmd, type: _type, ...rest } = user ?? { type: 'command', command: '' }
  return {
    script: lines.join('\n'),
    userScript: user ? `${user.command}\n` : null,
    statusLine: { ...rest, type: 'command', command: `sh ${shWord(files.script)}` },
    ...(files.config ? { config: `url = "${endpoint}"\n` } : {}),
  }
}
