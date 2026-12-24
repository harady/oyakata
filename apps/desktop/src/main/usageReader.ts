// What each conversation on this computer used, counted from the records Claude Code, Codex and Antigravity keep
// (see usageCount.ts in core), for the usage breakdown. Read only when the breakdown is open, off the
// main process (usageWorker.ts), newest record first and at a set pace.
//
// What was read is remembered, record by record: how far it was read, and what it used in each hour
// (in each day, once older than two days). A record read before is read again only from where it was
// left, so after the first time only what is new is read. Counts only: what was said is never kept,
// and nothing of it is sent anywhere.

import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PassThrough, pipeline } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'
import {
  addTokens,
  AntigravityRecordCounter,
  ClaudeRecordCounter,
  CodexRecordCounter,
  noTokens,
  recordCwd,
  type CodexCounterState,
  type UsageCountedVendor,
  type UsageReadProgress,
  type UsageRequest,
  type UsageTokens,
} from '@oyakata/core'

export type UsageVendor = UsageCountedVendor

/** One record, as found on disk. */
export interface UsageRecordFile {
  /** Names the record whatever folder or form it is in now: Codex moves and packs old ones. */
  key: string
  path: string
  vendor: UsageVendor
  /** The conversation's ID with its agent (a subagent's record: the conversation that started it). */
  session: string
  size: number
  mtimeMs: number
  /** Packed (Codex's `.jsonl.zst`): its size on disk is not how far it reads. */
  packed: boolean
}

/** Tokens as kept: input, 5-minute and 1-hour cache writes, cache reads, output, web searches, requests. */
export type KeptTokens = [number, number, number, number, number, number, number]

/** Start of the hour, or of the day once older, in milliseconds → model → tokens. */
export type UsedByTime = Record<string, Record<string, KeptTokens>>

/** What one record holds, as far as it was read. */
export interface UsageRecordRead {
  vendor: UsageVendor
  session: string
  cwd?: string
  /** Bytes read, in the record's unpacked form, to the end of its last whole line. */
  offset: number
  /** The record's size and time when it was read last; a packed one's size is that on disk. */
  size: number
  mtimeMs: number
  /** Claude Code: the replies last seen, to count each once; Codex: where its counting was; Antigravity: its last step counted. */
  recent?: string[]
  codex?: CodexCounterState
  lastStep?: number
  /** When it was last used, in milliseconds since the epoch. */
  lastAt?: number
  used: UsedByTime
  /** Claude Code: what it was copied with from other conversations, by their IDs. Not in `used`. */
  copied?: Record<string, UsedByTime>
}

export interface UsageReadCache {
  /** 1 counted the replies a copied conversation starts with again. */
  version: 2
  records: Record<string, UsageRecordRead>
}

export const emptyUsageCache = (): UsageReadCache => ({ version: 2, records: {} })

/** How long what was counted is kept: longer than the longest time shown, and than Claude Code keeps its records (30 days by default). */
export const USAGE_KEEP_MS = 90 * 24 * 3_600_000
/** Hours are kept as hours this long; after it, as days. */
export const USAGE_HOURS_MS = 48 * 3_600_000
/** How fast records are read, at most, in bytes a second. */
export const USAGE_READ_BYTES_PER_SECOND = 32 * 1024 * 1024

const HOUR_MS = 3_600_000
const CODEX_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(\.zst)?$/

async function entries(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The records changed since `since`, of every folder given, newest first. */
export async function listUsageRecords(homes: { claude: readonly string[]; codex: readonly string[]; antigravity?: readonly string[] }, since: number): Promise<UsageRecordFile[]> {
  const found: UsageRecordFile[] = []
  const add = async (path: string, key: string, vendor: UsageVendor, session: string, packed = false) => {
    try {
      const s = await stat(path)
      if (s.isFile() && s.mtimeMs >= since) found.push({ key, path, vendor, session, size: s.size, mtimeMs: s.mtimeMs, packed })
    } catch {
      // Gone since it was listed.
    }
  }
  for (const home of homes.claude) {
    const projects = join(home, 'projects')
    for (const folder of await entries(projects)) {
      if (!folder.isDirectory()) continue
      const dir = join(projects, folder.name)
      for (const e of await entries(dir)) {
        if (e.isFile() && e.name.endsWith('.jsonl')) {
          const session = e.name.slice(0, -'.jsonl'.length)
          await add(join(dir, e.name), `claude:${home}:${folder.name}/${e.name}`, 'claude', session)
        } else if (e.isDirectory()) {
          // A conversation's subagents, each in a record of its own.
          for (const sub of await entries(join(dir, e.name, 'subagents'))) {
            if (sub.isFile() && sub.name.endsWith('.jsonl')) await add(join(dir, e.name, 'subagents', sub.name), `claude:${home}:${folder.name}/${e.name}/${sub.name}`, 'claude', e.name)
          }
        }
      }
    }
  }
  for (const home of homes.codex) {
    // The same conversation may be there unpacked and packed both for a moment: the unpacked one.
    const records = new Map<string, { path: string; id: string; packed: boolean }>()
    const walk = async (dir: string, depth: number): Promise<void> => {
      for (const e of await entries(dir)) {
        if (e.isDirectory() && depth < 4) await walk(join(dir, e.name), depth + 1)
        const id = e.isFile() && e.name.startsWith('rollout-') ? CODEX_ID.exec(e.name) : null
        if (!id) continue
        const key = `codex:${home}:${id[1]}`
        if (!records.get(key) || records.get(key)!.packed) records.set(key, { path: join(dir, e.name), id: id[1]!, packed: !!id[2] })
      }
    }
    await walk(join(home, 'sessions'), 0)
    await walk(join(home, 'archived_sessions'), 0)
    for (const [key, r] of records) await add(r.path, key, 'codex', r.id, r.packed)
  }
  // Antigravity: a record for each conversation, in a folder named after it.
  for (const home of homes.antigravity ?? []) {
    const brain = join(home, 'brain')
    for (const e of await entries(brain)) {
      if (e.isDirectory()) await add(join(brain, e.name, '.system_generated', 'logs', 'transcript.jsonl'), `antigravity:${home}:${e.name}`, 'antigravity', e.name)
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/** Whether a record is to be read (again): new, grown or changed since it was read. */
export function usageRecordChanged(file: UsageRecordFile, read: UsageRecordRead | undefined): boolean {
  return !read || read.size !== file.size || read.mtimeMs !== file.mtimeMs
}

/** One pass over the records that are to be read, newest first. */
export interface UsagePass {
  listedAt: number
  /** When each was last written to. */
  changedAt: number[]
  /** When each was read, of those read so far. */
  readAt: number[]
}

/**
 * How far a pass has got for the time from `from` on. A record not written to since then holds nothing
 * of it, and those come last: the time is counted before they are read. No pass: not even listed yet.
 */
export function usageProgress(pass: UsagePass | null, from: number): UsageReadProgress {
  if (!pass) return { done: 0, total: 0, reading: true, readAt: 0 }
  const older = pass.changedAt.findIndex((at) => at < from)
  const total = older === -1 ? pass.changedAt.length : older
  const done = Math.min(pass.readAt.length, total)
  return { done, total, reading: done < total, readAt: done < total ? 0 : (pass.readAt[total - 1] ?? pass.listedAt) }
}

/** The start of the hour `at` is in, or of its day (here) once older than USAGE_HOURS_MS. */
export function usageBucket(at: number, now: number): number {
  if (now - at < USAGE_HOURS_MS) return at - (at % HOUR_MS)
  const day = new Date(at)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

const keep = (t: UsageTokens): KeptTokens => [t.input, t.cacheWrite5m, t.cacheWrite1h, t.cacheRead, t.output, t.webSearches, t.calls]
export const keptTokens = (k: KeptTokens): UsageTokens => ({ input: k[0], cacheWrite5m: k[1], cacheWrite1h: k[2], cacheRead: k[3], output: k[4], webSearches: k[5], calls: k[6] })

function noteRequest(read: UsageRecordRead, request: UsageRequest & { session?: string }, now: number): void {
  const at = Date.parse(request.at)
  if (!Number.isFinite(at) || now - at > USAGE_KEEP_MS) return
  const used = request.session && request.session !== read.session ? ((read.copied ??= {})[request.session] ??= {}) : read.used
  const bucket = (used[usageBucket(at, now)] ??= {})
  const was = bucket[request.model]
  bucket[request.model] = keep(addTokens(was ? keptTokens(was) : noTokens(), request.tokens))
  if (!read.lastAt || at > read.lastAt) read.lastAt = at
}

/** Holds reading to `bytesPerSecond`, and says whether to stop. */
export interface UsagePace {
  bytesPerSecond: number
  stopped(): boolean
}

/** A packed record, unpacked: an error at either end reaches the reader, and destroying it closes both. */
function unpacked(path: string): PassThrough {
  const out = new PassThrough()
  pipeline(createReadStream(path), createZstdDecompress(), out, () => {})
  return out
}

/**
 * Reads a record on from where it was read before (all of it, when it is new or was written anew),
 * at the pace given; the record as now read. Stopped, it is as far as it got.
 */
export async function readUsageRecord(file: UsageRecordFile, before: UsageRecordRead | undefined, pace: UsagePace, now = Date.now()): Promise<UsageRecordRead> {
  // Smaller than it was read: written anew. A packed one is the same record, read on in its unpacked form.
  const fresh = !before || (!file.packed && file.size < before.offset)
  const read: UsageRecordRead = fresh
    ? { vendor: file.vendor, session: file.session, offset: 0, size: 0, mtimeMs: 0, used: {} }
    : structuredClone(before)
  const claude = file.vendor === 'claude' ? new ClaudeRecordCounter(read.recent) : null
  const codex = file.vendor === 'codex' ? new CodexRecordCounter(read.codex) : null
  const antigravity = file.vendor === 'antigravity' ? new AntigravityRecordCounter(read.lastStep) : null
  // Packed: through `pipeline`, so that a record gone before it is read fails the read, not the
  // process, and that stopping closes the file as well.
  const source = file.packed ? unpacked(file.path) : createReadStream(file.path, { start: read.offset })
  let skip = file.packed ? read.offset : 0
  let rest: Buffer = Buffer.alloc(0)
  const started = Date.now()
  let taken = 0
  let stopped = false
  try {
    for await (const piece of source as AsyncIterable<Buffer>) {
      if (pace.stopped()) {
        stopped = true
        break
      }
      let chunk = piece
      if (skip > 0) {
        const n = Math.min(skip, chunk.length)
        skip -= n
        chunk = chunk.subarray(n)
        if (!chunk.length) continue
      }
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk
      let from = 0
      for (let end = all.indexOf(10); end !== -1; end = all.indexOf(10, from)) {
        const line = all.toString('utf8', from, end)
        read.cwd ??= recordCwd(line)
        const request: ReturnType<ClaudeRecordCounter['line']> = (claude ?? codex ?? antigravity!).line(line)
        // A copy starts with lines of the folder the first conversation was in, on another machine even: its own is where it went on.
        if (request && read.copied && !Object.keys(read.used).length && (request.session ?? read.session) === read.session) read.cwd = recordCwd(line) ?? read.cwd
        if (request) noteRequest(read, request, now)
        read.offset += end + 1 - from
        from = end + 1
      }
      rest = all.subarray(from)
      taken += chunk.length
      const ahead = (taken / pace.bytesPerSecond) * 1000 - (Date.now() - started)
      if (ahead > 0) await new Promise((r) => setTimeout(r, ahead))
    }
  } finally {
    source.destroy()
  }
  if (claude) read.recent = claude.remembered()
  if (codex) read.codex = codex.state()
  if (antigravity) read.lastStep = antigravity.lastStep()
  // Read to its end: not again till it changes. Stopped short: read on next time.
  if (!stopped) {
    read.size = file.size
    read.mtimeMs = file.mtimeMs
  }
  return read
}

function tidied(before: UsedByTime, now: number): UsedByTime {
  const used: UsedByTime = {}
  for (const [start, models] of Object.entries(before)) {
    const at = Number(start)
    if (now - at > USAGE_KEEP_MS) continue
    const bucket = (used[usageBucket(at, now)] ??= {})
    for (const [model, k] of Object.entries(models)) {
      const was = bucket[model]
      bucket[model] = was ? keep(addTokens(keptTokens(was), keptTokens(k))) : k
    }
  }
  return used
}

/** Puts hours older than USAGE_HOURS_MS into their days, and leaves out what is older than USAGE_KEEP_MS and records with nothing left. */
export function tidyUsageCache(cache: UsageReadCache, now: number): UsageReadCache {
  for (const [key, read] of Object.entries(cache.records)) {
    read.used = tidied(read.used, now)
    const copied = Object.entries(read.copied ?? {}).map(([from, used]) => [from, tidied(used, now)] as const).filter(([, used]) => Object.keys(used).length)
    if (copied.length) read.copied = Object.fromEntries(copied)
    else delete read.copied
    if (!copied.length && !Object.keys(read.used).length && now - read.mtimeMs > USAGE_KEEP_MS) delete cache.records[key]
  }
  return cache
}

/** What one conversation used, by time: its record and its subagents' as one. */
export type ConversationUse = Pick<UsageRecordRead, 'vendor' | 'session' | 'cwd' | 'lastAt' | 'used' | 'copied'>

function addUsed(to: UsedByTime, more: UsedByTime): void {
  for (const [start, models] of Object.entries(more)) {
    const bucket = (to[start] ??= {})
    for (const [model, k] of Object.entries(models)) bucket[model] = bucket[model] ? keep(addTokens(keptTokens(bucket[model]), keptTokens(k))) : k
  }
}

/** What each conversation used, of all that is kept from `from` on. */
export function usageByConversation(cache: UsageReadCache, from = 0): ConversationUse[] {
  const all = new Map<string, ConversationUse>()
  const since = (used: UsedByTime): UsedByTime => (from ? Object.fromEntries(Object.entries(used).filter(([start]) => Number(start) >= from)) : used)
  for (const read of Object.values(cache.records)) {
    const key = `${read.vendor}:${read.session}`
    let c = all.get(key)
    if (!c) all.set(key, (c = { vendor: read.vendor, session: read.session, used: {} }))
    c.cwd ??= read.cwd
    if (read.lastAt && (!c.lastAt || read.lastAt > c.lastAt)) c.lastAt = read.lastAt
    addUsed(c.used, since(read.used))
    for (const [of, used] of Object.entries(read.copied ?? {})) addUsed(((c.copied ??= {})[of] ??= {}), since(used))
  }
  return [...all.values()]
}

const VENDORS: readonly unknown[] = ['claude', 'codex', 'antigravity'] satisfies UsageVendor[]
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isUsed = (v: unknown): v is UsedByTime =>
  isRecord(v) && Object.values(v).every((models) => isRecord(models) && Object.values(models).every((k) => Array.isArray(k) && k.length === 7 && k.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)))

/** What another machine said its conversations used: of what it is given, only what has that form. */
export function conversationsUsed(said: unknown): ConversationUse[] {
  return (Array.isArray(said) ? (said as unknown[]) : []).flatMap((c) => {
    if (!isRecord(c) || !VENDORS.includes(c.vendor) || typeof c.session !== 'string' || !isUsed(c.used)) return []
    const copied = isRecord(c.copied) && Object.values(c.copied).every(isUsed) ? (c.copied as Record<string, UsedByTime>) : undefined
    return [{ vendor: c.vendor as UsageVendor, session: c.session, used: c.used, ...(typeof c.cwd === 'string' ? { cwd: c.cwd } : {}), ...(typeof c.lastAt === 'number' ? { lastAt: c.lastAt } : {}), ...(copied ? { copied } : {}) }]
  })
}

/** Counts kept of another machine without those older than USAGE_KEEP_MS; as given, when there are none. */
export function withoutOldUse(conversations: ConversationUse[], now: number): ConversationUse[] {
  const old = (used: UsedByTime): boolean => Object.keys(used).some((start) => now - Number(start) > USAGE_KEEP_MS)
  if (!conversations.some((c) => [c.used, ...Object.values(c.copied ?? {})].some(old))) return conversations
  return conversations.flatMap(({ copied: before, ...c }) => {
    const used = tidied(c.used, now)
    const copied = Object.entries(before ?? {}).map(([of, u]) => [of, tidied(u, now)] as const).filter(([, u]) => Object.keys(u).length)
    return copied.length || Object.keys(used).length ? [{ ...c, used, ...(copied.length ? { copied: Object.fromEntries(copied) } : {}) }] : []
  })
}

/** What one conversation used in a time. */
export interface SessionUsage {
  vendor: UsageVendor
  /** The conversation's ID with its agent. */
  session: string
  /** The machine it is on, by its name (see machineName); unset for this computer. */
  machine?: string
  cwd?: string
  lastAt?: number
  /** Model (and how it was priced) → tokens. */
  models: Record<string, UsageTokens>
}

/**
 * What each conversation used from `from` on: each hour or day that starts then or later. Older than
 * two days, only whole days are known, so a time longer than that is to start at the start of a day.
 * What a conversation was copied with counts for the one it came from; when that one was never read
 * (deleted before, say), for one copy of it: the one that holds the most.
 * `elsewhere`: what other machines counted, by their names. The same conversation on two of them (one
 * machine under two names, or folders they share) counts once, where it was used last.
 */
export function usageBySession(cache: UsageReadCache, from: number, elsewhere: Record<string, readonly ConversationUse[]> = {}): SessionUsage[] {
  const all = new Map<string, ConversationUse & { machine?: string }>()
  for (const c of usageByConversation(cache)) all.set(`${c.vendor}:${c.session}`, c)
  for (const [machine, conversations] of Object.entries(elsewhere)) {
    for (const c of conversations) {
      const known = all.get(`${c.vendor}:${c.session}`)
      if (!known || (c.lastAt ?? 0) > (known.lastAt ?? 0)) all.set(`${c.vendor}:${c.session}`, { ...c, machine })
    }
  }
  const calls = (used: UsedByTime): number => Object.values(used).reduce((n, models) => Object.values(models).reduce((m, k) => m + k[6], n), 0)
  /** By the ID of a conversation never read: the copy that counts for it. */
  const copies = new Map<string, { by: ConversationUse; calls: number }>()
  for (const c of all.values()) {
    for (const [of, used] of Object.entries(c.copied ?? {})) {
      if (all.has(`claude:${of}`)) continue
      const n = calls(used)
      if (n > (copies.get(of)?.calls ?? 0)) copies.set(of, { by: c, calls: n })
    }
  }
  const sessions: SessionUsage[] = []
  for (const c of all.values()) {
    const models: SessionUsage['models'] = {}
    const copied = Object.entries(c.copied ?? {}).flatMap(([of, used]) => (copies.get(of)?.by === c ? Object.entries(used) : []))
    for (const [start, used] of [...Object.entries(c.used), ...copied]) {
      if (Number(start) < from) continue
      for (const [model, k] of Object.entries(used)) models[model] = addTokens(models[model] ?? noTokens(), keptTokens(k))
    }
    if (Object.keys(models).length) sessions.push({ vendor: c.vendor, session: c.session, ...(c.machine === undefined ? {} : { machine: c.machine }), cwd: c.cwd, lastAt: c.lastAt, models })
  }
  return sessions
}
