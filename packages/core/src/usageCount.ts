// Counting what each conversation used, from the records the agents keep on this computer: how many
// tokens of each kind, and what the same would cost on the vendor's API. Pure functions only; the
// desktop app does the reading.
//
// - Claude Code writes a line for each part of a reply (its text, each tool call), each with the
//   reply's whole usage: a reply is counted once, by its ID. A subagent's replies, in files of their
//   own, count for the conversation that started it. A conversation copied from another (forked, or
//   gone back in) starts with the other's replies: they are told apart, and count for the other where it is counted too.
// - Codex writes, after each request, that request's tokens and its running total for the
//   conversation, and at times the same count again (only the rate limits changed): a request is
//   counted when the running total moves.
// - Antigravity writes each step of a conversation once, a model's step with its tokens (input
//   apart from what was read from the cache). Its models go by names with no public price, so its
//   tokens are counted and given no cost.
// - Grok Build keeps no count of each request in its records (its log keeps only some), so it is
//   not counted.
//
// Only counts are kept, never what was said. The cost is worked out from the counts when shown, so a
// corrected price applies to what was counted before too.

import type { Machine } from './place.ts'

/** The tokens of one or more requests to a model. */
export interface UsageTokens {
  /** Input not read from the cache. */
  input: number
  /** Input written to the cache, kept 5 minutes and 1 hour (Claude). */
  cacheWrite5m: number
  cacheWrite1h: number
  /** Input read from the cache. */
  cacheRead: number
  /** Output, reasoning included. */
  output: number
  /** Web searches the model ran (Claude). */
  webSearches: number
  /** Requests. */
  calls: number
}

/** One request, as counted: when, to which model and at which price (see usagePriceKey). */
export interface UsageRequest {
  /** ISO time the vendor wrote. */
  at: string
  /** The model and how it was priced, such as `claude-opus-5-5`, `claude-opus-5-5@fast`, `gpt-6.3-astra@long`. */
  model: string
  tokens: UsageTokens
}

export const noTokens = (): UsageTokens => ({ input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, webSearches: 0, calls: 0 })

export function addTokens(to: UsageTokens, more: UsageTokens): UsageTokens {
  to.input += more.input
  to.cacheWrite5m += more.cacheWrite5m
  to.cacheWrite1h += more.cacheWrite1h
  to.cacheRead += more.cacheRead
  to.output += more.output
  to.webSearches += more.webSearches
  to.calls += more.calls
  return to
}

/** All the tokens, of every kind. */
export const tokensInAll = (t: UsageTokens): number => t.input + t.cacheWrite5m + t.cacheWrite1h + t.cacheRead + t.output

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/**
 * One line of a Claude Code conversation record, if it is a reply with its usage: the reply's ID
 * (the same on every line of the reply) and what it used. Replies Claude Code makes up itself
 * (model `<synthetic>`) used nothing. `session`: the conversation it was a reply in, which in a
 * copy of that conversation is not the copy's own ID.
 */
export function claudeUsageLine(line: string): { id: string; session?: string; request: UsageRequest } | undefined {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return undefined
  let o: { type?: unknown; timestamp?: unknown; requestId?: unknown; uuid?: unknown; sessionId?: unknown; requestSessionId?: unknown; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> } }
  try {
    o = JSON.parse(line)
  } catch {
    return undefined
  }
  const message = o?.message
  const u = message?.usage
  if (o.type !== 'assistant' || !u || typeof u !== 'object') return undefined
  const model = typeof message.model === 'string' && message.model ? message.model : ''
  if (model === '<synthetic>') return undefined
  const id = [message.id, o.requestId, o.uuid].find((v): v is string => typeof v === 'string' && v.length > 0)
  if (!id || typeof o.timestamp !== 'string') return undefined
  const cache = (u.cache_creation ?? {}) as Record<string, unknown>
  const write1h = count(cache.ephemeral_1h_input_tokens)
  const write5m = cache.ephemeral_5m_input_tokens === undefined ? Math.max(0, count(u.cache_creation_input_tokens) - write1h) : count(cache.ephemeral_5m_input_tokens)
  const tokens: UsageTokens = {
    input: count(u.input_tokens),
    cacheWrite5m: write5m,
    cacheWrite1h: write1h,
    cacheRead: count(u.cache_read_input_tokens),
    output: count(u.output_tokens),
    webSearches: count((u.server_tool_use as Record<string, unknown> | undefined)?.web_search_requests),
    calls: 1,
  }
  const prompt = tokens.input + tokens.cacheWrite5m + tokens.cacheWrite1h + tokens.cacheRead
  const variant = u.speed === 'fast' ? '@fast' : prompt > (CLAUDE_LONG_PROMPT[priceModel(model, CLAUDE_PRICES) ?? ''] ?? Infinity) ? '@long' : ''
  // A copy either keeps the first conversation's ID on the line, or takes its own and names the first beside it.
  const session = [o.requestSessionId, o.sessionId].find((v): v is string => typeof v === 'string' && v.length > 0)
  return { id, ...(session ? { session } : {}), request: { at: o.timestamp, model: model + variant, tokens } }
}

/**
 * How many reply IDs a reader of one Claude Code record remembers, to count a reply once: the lines of
 * a reply nearly always follow each other, and the farthest apart seen were a few hundred replies.
 */
export const CLAUDE_RECENT_REPLIES = 1000

/** Counts each reply of one Claude Code record once, line by line; `recent` carries on from a read before. */
export class ClaudeRecordCounter {
  private readonly recent: string[]
  private readonly known: Set<string>
  constructor(recent: readonly string[] = []) {
    this.recent = recent.slice(-CLAUDE_RECENT_REPLIES)
    this.known = new Set(this.recent)
  }
  /** The request on this line, the first time its reply is seen, and the conversation it was made in. */
  line(line: string): (UsageRequest & { session?: string }) | undefined {
    const reply = claudeUsageLine(line)
    if (!reply || this.known.has(reply.id)) return undefined
    this.known.add(reply.id)
    this.recent.push(reply.id)
    if (this.recent.length > CLAUDE_RECENT_REPLIES) this.known.delete(this.recent.shift()!)
    return { ...reply.request, ...(reply.session ? { session: reply.session } : {}) }
  }
  /** The reply IDs to carry on with, at the next read of the same record. */
  remembered(): string[] {
    return [...this.recent]
  }
}

/** Counts each model step of one Antigravity record once, line by line; `lastStep` carries on from a read before. */
export class AntigravityRecordCounter {
  private step: number
  constructor(lastStep = -1) {
    this.step = lastStep
  }
  line(line: string): UsageRequest | undefined {
    if (!line.includes('"input_tokens"')) return undefined
    const o = parse(line)
    if (!o || typeof o.step_index !== 'number' || typeof o.created_at !== 'string') return undefined
    // Written again from its start: a step seen is not counted twice.
    if (o.step_index <= this.step) return undefined
    this.step = o.step_index
    // A CHECKPOINT step keeps tokens but no model: counted under no model, which the screen names.
    const model = typeof o.model === 'string' && o.model ? o.model : ''
    return {
      at: o.created_at,
      model: ANTIGRAVITY_MODEL + model,
      tokens: { input: count(o.input_tokens), cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: count(o.cache_read_tokens), output: count(o.output_tokens), webSearches: 0, calls: 1 },
    }
  }
  lastStep(): number {
    return this.step
  }
}

/**
 * Antigravity's models, as counted: its own names (`gemini-4-hydrogen-high`, `claude-sonnet-5-5-high`)
 * are not those of a public price list, so they are kept apart from the priced ones and never priced.
 */
const ANTIGRAVITY_MODEL = 'antigravity:'

/** Whether a model as counted is Antigravity's, whose price is not published. */
export const usagePriceUnpublished = (model: string): boolean => model.startsWith(ANTIGRAVITY_MODEL)

/** Where a reader of one Codex record was: the model in use and the running total last seen. */
export interface CodexCounterState {
  model?: string
  total?: string
}

/** Counts each request of one Codex record once, line by line; `state` carries on from a read before. */
export class CodexRecordCounter {
  private readonly at: CodexCounterState
  constructor(state: CodexCounterState = {}) {
    this.at = { ...state }
  }
  line(line: string): UsageRequest | undefined {
    const head = line.slice(0, 200)
    if (head.includes('"turn_context"') || head.includes('"session_meta"')) {
      const model = (parse(line)?.payload as Record<string, unknown> | undefined)?.model
      if (typeof model === 'string' && model) this.at.model = model
      return undefined
    }
    if (!line.includes('"token_count"')) return undefined
    const o = parse(line)
    const info = (o?.payload as Record<string, unknown> | undefined)?.info as Record<string, unknown> | undefined
    if (!info?.total_token_usage || typeof o?.timestamp !== 'string') return undefined
    const total = JSON.stringify(info.total_token_usage)
    if (total === this.at.total) return undefined
    this.at.total = total
    const last = info.last_token_usage as Record<string, unknown> | undefined
    if (!last) return undefined
    const input = count(last.input_tokens)
    const cached = Math.min(input, count(last.cached_input_tokens))
    const model = this.at.model ?? ''
    const long = input > (CODEX_LONG_PROMPT[priceModel(model, CODEX_PRICES) ?? ''] ?? Infinity)
    return {
      at: o.timestamp,
      model: model + (long ? '@long' : ''),
      tokens: { input: input - cached, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: cached, output: count(last.output_tokens), webSearches: 0, calls: 1 },
    }
  }
  state(): CodexCounterState {
    return { ...this.at }
  }
}

/** The folder a record says its conversation works in, if this line says it (Claude Code: most lines; Codex: its first). */
export function recordCwd(line: string): string | undefined {
  const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line)
  if (!m) return undefined
  try {
    const cwd = JSON.parse(m[1]!)
    return typeof cwd === 'string' && cwd ? cwd : undefined
  } catch {
    return undefined
  }
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const o = JSON.parse(line)
    return o && typeof o === 'object' ? o : undefined
  } catch {
    return undefined
  }
}

/** The date the prices below were read from the vendors' public price pages. */
export const USAGE_PRICES_DATE = '2026-12-22'

/**
 * Claude's API prices, in US dollars for a million tokens: input, a 5-minute cache write, a 1-hour
 * cache write, a cache read, output.
 */
const CLAUDE_PRICES: Record<string, readonly [number, number, number, number, number]> = {
  'claude-fable-5-2': [8, 10, 16, 0.2, 40],
  'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-fable-5': [10, 12.5, 20, 1, 50],
  'claude-opus-5-6': [4, 5, 8, 0.2, 20],
  'claude-opus-5-5': [4, 5, 8, 0.2, 20],
  'claude-opus-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-7': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-6': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-5': [5, 6.25, 10, 0.5, 25],
  'claude-sonnet-5-6': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5-5': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
  'claude-sonnet-4-6': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4-5': [3, 3.75, 6, 0.3, 15],
  'claude-haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5],
  'claude-haiku-4-5': [1, 1.25, 2, 0.1, 5],
}
/** Prompts longer than this are priced as below, for the whole request. */
const CLAUDE_LONG_PROMPT: Record<string, number> = { 'claude-haiku-5-5': 100_000 }
const CLAUDE_LONG_PRICES: Record<string, readonly [number, number, number, number, number]> = { 'claude-haiku-5-5': [0.5, 0.625, 1, 0.05, 2.5] }
/** Fast mode multiplies every price. */
const CLAUDE_FAST: Record<string, number> = { 'claude-fable-5-2': 2, 'claude-opus-5-6': 2, 'claude-opus-5-5': 2, 'claude-opus-5': 2 }
const CLAUDE_WEB_SEARCH_USD = 10 / 1000

/** OpenAI's API prices for the models Codex uses: input, cached input, output. */
const CODEX_PRICES: Record<string, readonly [number, number, number]> = {
  'gpt-6.3-astra': [8, 0.4, 40],
  'gpt-6.2-astra': [8, 0.4, 40],
  'gpt-6-astra': [10, 1, 50],
  'gpt-6.2-sol': [2, 0.1, 10],
  'gpt-6.1-sol': [2, 0.1, 10],
  'gpt-6-sol': [2, 0.2, 10],
  'gpt-6.1-terra': [1, 0.05, 5],
  'gpt-6-luna': [0.1, 0.01, 0.5],
}
/** Requests with more input than this are priced as below, for the whole request. */
const CODEX_LONG_PRICES: Record<string, readonly [number, number, number]> = {
  'gpt-6.3-astra': [16, 0.8, 60],
  'gpt-6.2-astra': [16, 0.8, 60],
  'gpt-6-astra': [20, 2, 75],
  'gpt-6.2-sol': [4, 0.2, 15],
  'gpt-6.1-sol': [4, 0.2, 15],
  'gpt-6-sol': [4, 0.4, 15],
  'gpt-6.1-terra': [2, 0.1, 7.5],
  'gpt-6-luna': [0.2, 0.02, 0.75],
}
const CODEX_LONG_PROMPT: Record<string, number> = Object.fromEntries(Object.keys(CODEX_LONG_PRICES).map((k) => [k, 272_000]))

/** What may follow a model's ID in a price table: a date (`-20251001`, `-2026-12-01`), a tag (`[1m]`). */
const DATED = /^(-\d{8}|-\d{4}-\d{2}-\d{2})?(\[[^\]]*\])?$/

/** The model in a price table that `model` is priced as: itself, or itself with a date or a tag after it. Never one it merely begins with. */
function priceModel(model: string, table: Record<string, unknown>): string | undefined {
  if (model in table) return model
  return Object.keys(table).find((k) => model.startsWith(k) && DATED.test(model.slice(k.length)))
}

/**
 * What these tokens would cost on the vendor's API, in US dollars; `undefined` for a model with no
 * price here (it is shown so, and left out of totals: never as nothing).
 */
export function usageCostUsd(model: string, t: UsageTokens): number | undefined {
  if (usagePriceUnpublished(model)) return undefined
  const [name, variant] = model.split('@') as [string, string | undefined]
  const claude = priceModel(name, CLAUDE_PRICES)
  if (claude) {
    const p = (variant === 'long' && CLAUDE_LONG_PRICES[claude]) || CLAUDE_PRICES[claude]!
    const times = variant === 'fast' ? (CLAUDE_FAST[claude] ?? 1) : 1
    return (times * (t.input * p[0] + t.cacheWrite5m * p[1] + t.cacheWrite1h * p[2] + t.cacheRead * p[3] + t.output * p[4])) / 1e6 + t.webSearches * CLAUDE_WEB_SEARCH_USD
  }
  const codex = priceModel(name, CODEX_PRICES)
  if (codex) {
    const p = (variant === 'long' && CODEX_LONG_PRICES[codex]) || CODEX_PRICES[codex]!
    return (t.input * p[0] + t.cacheRead * p[1] + t.output * p[2]) / 1e6
  }
  return undefined
}

/** A model's name as shown, without how it was priced. */
export const usageModelName = (model: string): string => model.replace(ANTIGRAVITY_MODEL, '').split('@')[0]!

/** The agents whose use is counted. */
export type UsageCountedVendor = 'claude' | 'codex' | 'antigravity'

/** One conversation's use in a time, as the breakdown is given it: named after its session here, if it has one. */
export interface UsageConversation {
  vendor: UsageCountedVendor
  /** The conversation's ID with its agent. */
  id: string
  /** The session here it belongs to, and that session's name. */
  sessionId?: string
  title?: string
  /** The folder it worked in, as a place (see place.ts) when it is on another machine. */
  cwd?: string
  lastAt?: number
  /** Model (and how it was priced) → tokens. */
  models: Record<string, UsageTokens>
}

export type UsageGroupBy = 'session' | 'project' | 'model'

/** A row of the breakdown: a session (or a conversation with none here), a project folder, or a model. */
export interface UsageBreakdownRow {
  key: string
  label: string
  /** Under a session's name: its folder. (A conversation with no session here is named after its folder.) */
  detail?: string
  /** The folder it worked in last, for a session or a conversation. */
  cwd?: string
  vendor?: UsageCountedVendor
  /** The session to open, for a row that is one. */
  sessionId?: string
  /** What it would cost on the API, of the tokens with a price; none when no token of it has a price. */
  costUsd?: number
  /** Some of its tokens have no price, and are not in its cost. */
  partlyUnpriced: boolean
  /** It has no cost because its agent's prices are not published (Antigravity), not for a model missing from the prices here. */
  unpublished?: true
  tokens: number
  lastAt?: number
  /** Its part of the total cost, 0 to 1; none without a cost. */
  share?: number
}

/** The last part of a folder's path. */
export const usageFolderLabel = (cwd: string | undefined): string => (cwd ? (cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? cwd) : '')

/**
 * The breakdown by session, project folder or model: biggest cost first, then those with no price by
 * their tokens. A session's conversations (one taken up again, its earlier ones) are one row.
 */
export function usageBreakdown(conversations: readonly UsageConversation[], by: UsageGroupBy): { rows: UsageBreakdownRow[]; totalUsd: number } {
  const rows = new Map<string, UsageBreakdownRow & { priced: boolean }>()
  const row = (key: string, make: () => UsageBreakdownRow) => {
    let r = rows.get(key)
    if (!r) rows.set(key, (r = { ...make(), priced: false }))
    return r
  }
  for (const c of conversations) {
    for (const [model, t] of Object.entries(c.models)) {
      const r =
        by === 'model'
          ? // Antigravity's models apart from those of the same name elsewhere: they are priced differently.
            row('model:' + model.split('@')[0], () => ({ key: 'model:' + model.split('@')[0], label: usageModelName(model), vendor: c.vendor, partlyUnpriced: false, tokens: 0 }))
          : by === 'project'
            ? row('project:' + (c.cwd ?? ''), () => ({ key: 'project:' + (c.cwd ?? ''), label: usageFolderLabel(c.cwd), detail: c.cwd, partlyUnpriced: false, tokens: 0 }))
            : row(c.sessionId ? 'session:' + c.sessionId : `${c.vendor}:${c.id}`, () => ({
                key: c.sessionId ? 'session:' + c.sessionId : `${c.vendor}:${c.id}`,
                label: c.title || usageFolderLabel(c.cwd),
                detail: c.title ? usageFolderLabel(c.cwd) : undefined,
                vendor: c.vendor,
                sessionId: c.sessionId,
                partlyUnpriced: false,
                tokens: 0,
              }))
      const cost = usageCostUsd(model, t)
      if (usagePriceUnpublished(model)) r.unpublished = true
      if (cost === undefined) r.partlyUnpriced = true
      else {
        r.costUsd = (r.costUsd ?? 0) + cost
        r.priced = true
      }
      r.tokens += tokensInAll(t)
      const last = !r.lastAt || (!!c.lastAt && c.lastAt > r.lastAt)
      if (last) r.lastAt = c.lastAt
      if (last && by === 'session') {
        r.cwd = c.cwd
        if (c.title) r.detail = usageFolderLabel(c.cwd)
      }
    }
  }
  const all = [...rows.values()].filter((r) => r.tokens > 0)
  const totalUsd = all.reduce((sum, r) => sum + (r.costUsd ?? 0), 0)
  for (const r of all) {
    // Unpriced only: not "partly".
    if (!r.priced) r.partlyUnpriced = false
    else delete r.unpublished
    if (r.costUsd !== undefined && totalUsd > 0) r.share = r.costUsd / totalUsd
  }
  all.sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.tokens - a.tokens)
  return { rows: all.map(({ priced: _, ...r }) => r), totalUsd }
}

/** How far the reading of the records has got. */
/** How far reading has got for the time asked about: records older than it are read after, and not in this. */
export interface UsageReadProgress {
  /** Records read of those to read, in this pass. */
  done: number
  total: number
  reading: boolean
  /** When all there was to read had been read; 0 before that. */
  readAt: number
}

/** Another machine sessions here are on. `countedAt`: when what it used was counted last, which is what is shown; unset when it never was. */
export interface UsageMachine {
  machine: Machine
  countedAt?: number
  /** It is counting now. */
  counting?: true
}

/** What the breakdown is given: each conversation's use as counted so far, and how far reading has got. */
export interface UsageBreakdownAnswer {
  conversations: UsageConversation[]
  progress: UsageReadProgress
  machines: UsageMachine[]
}
