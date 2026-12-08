// Keys are closed over these counters. Never turn an input string into an event property.
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const metrics = {
  app_started: { event: 'app_started' },
  workbench_created: { event: 'workbench_created' },
  chat_only_started: { event: 'chat_only_started' },
  session_message_delivered: { event: 'session_message_delivered' },
  claude: { event: 'agent_started', agent: 'claude' },
  codex: { event: 'agent_started', agent: 'codex' },
  grok: { event: 'agent_started', agent: 'grok' },
  antigravity: { event: 'agent_started', agent: 'antigravity' },
  other: { event: 'agent_started', agent: 'other' },
  agent_start: { event: 'operation_failed', kind: 'agent_start' },
  message_delivery: { event: 'operation_failed', kind: 'message_delivery' },
  crash: { event: 'operation_failed', kind: 'crash' },
} as const

export type Metric = keyof typeof metrics
const versionPattern = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
const uuidPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const maxCount = 65_535
// Even an opt-out followed immediately by an opt-in uses just one temporary file.
let writing = Promise.resolve()
type Row = [day: string, version: string, metric: Metric, total: number, acknowledged: number]
type Send = (events: object[], signal: AbortSignal) => Promise<boolean>

function isRow(value: unknown): value is Row {
  if (!Array.isArray(value) || value.length !== 5) return false
  const [day, version, metric, total, acknowledged] = value
  return typeof day === 'string' && dayPattern.test(day) && typeof version === 'string' && versionPattern.test(version)
    && typeof metric === 'string' && Object.hasOwn(metrics, metric)
    && Number.isInteger(total) && total > 0 && total <= maxCount
    && Number.isInteger(acknowledged) && acknowledged >= 0 && acknowledged <= total
}

/** One writer (the primary app instance). Only a random ID and daily counter totals survive a restart. */
export class DailyCounts {
  private file: string
  private id: string
  private rows = new Map<string, Row>()
  private saving?: NodeJS.Timeout
  private generation = 0
  private request?: AbortController
  private closed = false
  private version: string
  private os: string
  private send: Send
  private day: () => string

  constructor(folder: string, version: string, os: string, send: Send, day = () => new Date().toISOString().slice(0, 10)) {
    if (!versionPattern.test(version) || !['win32', 'darwin', 'linux'].includes(os)) throw Error('Unsupported build')
    this.version = version
    this.os = os
    this.send = send
    this.day = day
    this.file = join(folder, 'telemetry-counts.json')
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.id = randomUUID()
      writeFileSync(this.file, this.snapshot(), { flag: 'wx', mode: 0o600 })
      return
    }
    const stored = JSON.parse(raw)
    if (typeof stored?.id !== 'string' || !uuidPattern.test(stored.id) || !Array.isArray(stored.rows)) throw Error('Invalid counters')
    this.id = stored.id
    for (const row of stored.rows) {
      if (isRow(row)) this.rows.set(row.slice(0, 3).join('/'), row)
    }
    this.prune()
  }

  add(metric: Metric, amount = 1): void {
    if (this.closed || !Object.hasOwn(metrics, metric) || !Number.isSafeInteger(amount) || amount < 1) return
    const day = this.day()
    const key = [day, this.version, metric].join('/')
    const row = this.rows.get(key) ?? [day, this.version, metric, 0, 0]
    row[3] = Math.min(maxCount, row[3] + amount)
    this.rows.set(key, row)
    this.saveSoon()
  }

  async flush(): Promise<void> {
    if (this.closed || this.request) return
    const pending = [...this.rows.values()].filter((r) => r[3] > r[4]).slice(0, 256)
    if (!pending.length) return
    const totals = pending.map((r) => r[3])
    const events = pending.map(([day, version, metric], i) => {
      const { event, ...category } = metrics[metric]
      return { event, properties: { distinct_id: this.id, day, version, os: this.os, count: totals[i],
        ...category, $geoip_disable: true, $process_person_profile: false } }
    })
    const request = this.request = new AbortController()
    const timeout = setTimeout(() => request.abort(), 5000)
    try {
      if (await this.send(events, request.signal) && !this.closed && !request.signal.aborted) {
        pending.forEach((row, i) => { row[4] = totals[i]! })
        this.prune()
        this.saveSoon()
      }
    } catch {
      // Offline or timed out. Retrying the same cumulative total is safe.
    } finally {
      clearTimeout(timeout)
      this.request = undefined
    }
  }

  private prune(): void {
    const today = this.day()
    for (const [key, row] of this.rows) if (row[0] < today && row[3] === row[4]) this.rows.delete(key)
  }

  private snapshot(): string {
    return JSON.stringify({ id: this.id, rows: [...this.rows.values()] })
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
          if (this.generation === generation) renameSync(tmp, this.file)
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
