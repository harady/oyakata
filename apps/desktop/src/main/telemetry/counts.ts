// Keys are closed over these counters. Never turn an input string into an event property.
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { timed } from '../../shared/slowCalls.ts'

/** Each counter and the property that carries it. */
export const metrics = {
  app_started: 'app_started',
  workbench_created: 'workbench_created',
  chat_only_started: 'chat_only_started',
  session_message_delivered: 'session_message_delivered',
  claude: 'agent_started_claude',
  codex: 'agent_started_codex',
  grok: 'agent_started_grok',
  antigravity: 'agent_started_antigravity',
  other: 'agent_started_other',
  agent_start: 'failed_agent_start',
  message_delivery: 'failed_message_delivery',
  crash: 'failed_crash',
  handoff: 'used_handoff',
  changes: 'used_changes',
  jump: 'used_jump',
  search: 'used_search',
  editor: 'used_editor',
  browser: 'used_browser',
  scheduled: 'used_scheduled',
  workbench_switch: 'used_workbench_switch',
} as const

/** What is said of a day besides its counts: each a value from its own list, and nothing else. */
export const facts = {
  setup_step: ['installed', 'agent_found', 'session_started', 'message_sent'],
  startup_time: ['under_1s', 'under_2s', 'under_4s', 'under_8s', '8s_or_more'],
  memory_use: ['under_300mb', 'under_500mb', 'under_800mb', 'under_1200mb', 'under_2000mb', '2000mb_or_more'],
  setting_theme: ['system', 'light', 'dark'],
  setting_language: ['system', 'en', 'ja'],
  setting_session_view: ['chat', 'terminal'],
  setting_default_agent: ['claude', 'codex', 'grok', 'antigravity', 'shell', 'other'],
  setting_permission: ['agent_default', 'plan', 'manual', 'default', 'read-only', 'acceptEdits', 'workspace-write', 'auto', 'bypassPermissions', 'full-access'],
  setting_keep_awake: ['on', 'agent', 'off'],
  setting_notify_finished: ['system', 'sound', 'unread'],
  setting_notify_needs_you: ['system', 'sound', 'unread'],
  setting_phone: ['on', 'off'],
} as const
export type Fact = keyof typeof facts
// Of these, a day keeps the furthest in the list: the slowest start, the most memory.
const furthest: readonly Fact[] = ['setup_step', 'startup_time', 'memory_use']

export type Metric = keyof typeof metrics
const versionPattern = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
const uuidPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const maxCount = 65_535
// A computer that cannot reach the receiver keeps this many days; older ones are dropped.
const keptDays = 30
// Even an opt-out followed immediately by an opt-in uses just one temporary file.
let writing = Promise.resolve()
type Row = [day: string, version: string, metric: Metric, total: number]
type Said = [day: string, version: string, fact: Fact, value: string]
type Send = (events: object[], signal: AbortSignal) => Promise<boolean>

function isRow(value: unknown): value is Row {
  if (!Array.isArray(value) || value.length !== 4) return false
  const [day, version, metric, total] = value
  return typeof day === 'string' && dayPattern.test(day) && typeof version === 'string' && versionPattern.test(version)
    && typeof metric === 'string' && Object.hasOwn(metrics, metric)
    && Number.isInteger(total) && total > 0 && total <= maxCount
}

const position = (fact: Fact, value: unknown): number => (facts[fact] as readonly unknown[]).indexOf(value)

function isSaid(value: unknown): value is Said {
  if (!Array.isArray(value) || value.length !== 4) return false
  const [day, version, fact, said] = value
  return typeof day === 'string' && dayPattern.test(day) && typeof version === 'string' && versionPattern.test(version)
    && typeof fact === 'string' && Object.hasOwn(facts, fact) && position(fact as Fact, said) >= 0
}

/**
 * One writer (the primary app instance). Only a random ID, daily counter totals, the furthest setup step, what has been
 * told of it, the last hour said to be in use and a first start not yet told survive a restart.
 */
export class DailyCounts {
  private file: string
  private id: string
  private rows = new Map<string, Row>()
  private said = new Map<string, Said>()
  // The furthest setup step ever reached, so a day without its evidence still says it.
  private step = 0
  // For a new installation only: the furthest setup step the receiver was told as it was reached.
  private told?: number
  // The first start of a new installation, held until the receiver has taken it.
  private first?: [day: string, version: string]
  // The last UTC hour the receiver was told the app is in use, as in 2026-01-01T09.
  private pinged?: string
  // The last hour a person or an agent did something.
  private activeHour?: string
  private saving?: NodeJS.Timeout
  private generation = 0
  private request?: AbortController
  private closed = false
  private version: string
  private os: string
  private send: Send
  private time: () => string

  /** `firstStart` says this is a new installation; it is heeded only while there is no file of counts yet. */
  constructor(folder: string, version: string, os: string, send: Send, time = () => new Date().toISOString(), firstStart = false) {
    if (!versionPattern.test(version) || !['win32', 'darwin', 'linux'].includes(os)) throw Error('Unsupported build')
    this.version = version
    this.os = os
    this.send = send
    this.time = time
    this.file = join(folder, 'telemetry-counts.json')
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.id = randomUUID()
      if (firstStart) {
        this.first = [this.day(), version]
        this.told = 0
      }
      writeFileSync(this.file, this.snapshot(), { flag: 'wx', mode: 0o600 })
      return
    }
    const stored = JSON.parse(raw)
    if (typeof stored?.id !== 'string' || !uuidPattern.test(stored.id) || !Array.isArray(stored.rows)) throw Error('Invalid counters')
    this.id = stored.id
    for (const row of stored.rows) {
      if (isRow(row)) this.rows.set(row.slice(0, 3).join('/'), row)
    }
    for (const entry of Array.isArray(stored.said) ? stored.said : []) {
      if (isSaid(entry)) this.said.set(`${entry[0]}/${entry[2]}`, entry)
    }
    if (position('setup_step', stored.step) > 0) this.step = position('setup_step', stored.step)
    if (position('setup_step', stored.told) >= 0) this.told = position('setup_step', stored.told)
    const [firstDay, firstVersion] = Array.isArray(stored.first) ? stored.first : []
    if (typeof firstDay === 'string' && dayPattern.test(firstDay) && typeof firstVersion === 'string' && versionPattern.test(firstVersion)) {
      this.first = [firstDay, firstVersion]
    }
    if (typeof stored.pinged === 'string' && stored.pinged.length <= 13) this.pinged = stored.pinged
    this.prune()
  }

  private day(): string {
    return this.time().slice(0, 10)
  }

  add(metric: Metric, amount = 1): void {
    if (this.closed || !Object.hasOwn(metrics, metric) || !Number.isSafeInteger(amount) || amount < 1) return
    const day = this.day()
    const key = [day, this.version, metric].join('/')
    const row = this.rows.get(key) ?? [day, this.version, metric, 0]
    row[3] = Math.min(maxCount, row[3] + amount)
    this.rows.set(key, row)
    this.saveSoon()
  }

  /** A person or an agent did something: the first time in a clock hour says at once that the app is in use. */
  active(): void {
    const hour = this.time().slice(0, 13)
    if (this.closed || this.activeHour === hour) return
    this.activeHour = hour
    if (this.pinged !== hour) void this.flush()
  }

  /** Says something of today. A value not in its list is left out. */
  note(fact: Fact, value: string): void {
    if (this.closed || !Object.hasOwn(facts, fact) || position(fact, value) < 0) return
    const day = this.day()
    const key = `${day}/${fact}`
    const before = this.said.get(key)
    let at = position(fact, value)
    const reached = this.step
    if (fact === 'setup_step') at = this.step = Math.max(this.step, at)
    if (before && furthest.includes(fact)) at = Math.max(at, position(fact, before[3]))
    const said = facts[fact][at]!
    if (before?.[3] !== said || before[1] !== this.version) {
      this.said.set(key, [day, this.version, fact, said])
      this.saveSoon()
    }
    // A new installation says how far it has come as it gets there: the person may not open the app another day.
    if (this.step > reached && this.told !== undefined) void this.flush()
  }

  /**
   * Sends at once a first start and how far a new installation has come, then the days that are over, one event
   * for each, and, in a clock hour with activity, that the app is in use. Days are forgotten once taken; an hour
   * that passed unsent is not made up for.
   */
  async flush(): Promise<void> {
    if (this.closed || this.request) return
    this.prune()
    const today = this.day()
    const hour = this.time().slice(0, 13)
    const inUse = this.activeHour === hour && this.pinged !== hour
    const over = [...this.rows].filter(([, row]) => row[0] < today)
    const saidThen = [...this.said].filter(([, entry]) => entry[0] < today)
    const first = this.first
    const step = this.step
    const further = this.told !== undefined && step > this.told
    if (!inUse && !first && !further && !over.length && !saidThen.length) return
    const days = new Map<string, { version: string; properties: Record<string, number | string> }>()
    // A day with an update in it goes out once, under the newer version.
    const dayOf = (day: string, version: string) => {
      const entry = days.get(day) ?? { version, properties: {} }
      if (version.localeCompare(entry.version, 'en', { numeric: true }) > 0) entry.version = version
      days.set(day, entry)
      return entry.properties
    }
    for (const [, [day, version, metric, total]] of over) {
      const properties = dayOf(day, version)
      properties[metrics[metric]] = Math.min(maxCount, Number(properties[metrics[metric]] ?? 0) + total)
    }
    for (const [, [day, version, fact, value]] of saidThen) dayOf(day, version)[fact] = value
    // The receiver works out an approximate location from the connection.
    const record = (event: string, day: string, version: string, properties: Record<string, number | string> = {}) => ({
      event,
      properties: { distinct_id: this.id, day, version, os: this.os, ...properties, $process_person_profile: false },
    })
    const events = [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, { version, properties }]) => record('usage_day', day, version, properties))
    if (further) events.unshift(record('setup_progress', today, this.version, { setup_step: facts.setup_step[step]! }))
    if (first) events.unshift(record('first_start', ...first))
    if (inUse) events.push(record('in_use', today, this.version))
    const request = this.request = new AbortController()
    const timeout = setTimeout(() => request.abort(), 5000)
    try {
      if (await this.send(events, request.signal) && !this.closed && !request.signal.aborted) {
        for (const [key] of over) this.rows.delete(key)
        for (const [key] of saidThen) this.said.delete(key)
        this.first = undefined
        if (further) this.told = step
        // Only what was in this request: an hour that began to be active meanwhile is still to be said.
        if (inUse) this.pinged = hour
        // Written at once: what is still on disk after a crash would be sent again.
        this.checkpoint()
      }
    } catch {
      // Offline or timed out. The days stay for the next try.
    } finally {
      clearTimeout(timeout)
      this.request = undefined
    }
    // A step reached while that was under way goes now; one that was not taken waits for the next try.
    if (this.step > step && this.told === step) void this.flush()
  }

  private prune(): void {
    const today = this.day()
    const held = [...this.rows.values(), ...this.said.values()].map((entry) => entry[0])
    const over = [...new Set(held.filter((day) => day < today))].sort()
    const dropped = new Set(over.slice(0, -keptDays))
    for (const [key, row] of this.rows) if (dropped.has(row[0])) this.rows.delete(key)
    for (const [key, entry] of this.said) if (dropped.has(entry[0])) this.said.delete(key)
  }

  private snapshot(): string {
    return JSON.stringify({ id: this.id, rows: [...this.rows.values()], said: [...this.said.values()], step: facts.setup_step[this.step], told: this.told === undefined ? undefined : facts.setup_step[this.told], first: this.first, pinged: this.pinged })
  }

  private saveSoon(): void {
    if (this.saving) return
    this.saving = setTimeout(() => {
      this.saving = undefined
      const generation = ++this.generation
      const tmp = this.file + '.writing'
      writing = writing.then(async () => {
        if (this.generation !== generation) return
        try {
          await writeFile(tmp, this.snapshot(), { mode: 0o600 })
          if (this.generation === generation) timed('putting the usage counts in place', () => renameSync(tmp, this.file))
        } finally {
          rmSync(tmp, { force: true })
        }
      }).catch(() => { /* A later checkpoint can still save the counters. */ })
    }, 500)
    this.saving.unref()
  }

  /** Also works during a fatal exception, when an asynchronous write may never finish. */
  checkpoint(): void {
    if (this.closed) return
    ++this.generation
    clearTimeout(this.saving)
    this.saving = undefined
    try {
      writeFileSync(this.file + '.tmp', this.snapshot(), { mode: 0o600 })
      renameSync(this.file + '.tmp', this.file)
    } catch { /* A telemetry write must never prevent shutdown or crash handling. */ }
  }

  close(discard: boolean): void {
    if (!discard) this.checkpoint()
    this.closed = true
    this.generation++
    clearTimeout(this.saving)
    this.request?.abort()
    if (discard) discardCounts(this.file)
  }
}

export function discardCounts(file: string): void {
  for (const path of [file, file + '.tmp', file + '.writing']) {
    try { rmSync(path, { force: true }) } catch { /* The stored preference still bars delivery. */ }
  }
}
