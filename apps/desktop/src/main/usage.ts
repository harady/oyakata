// Subscription usage for the usage bar.
//
// - Claude Code: the status line relay of Oyakata's sessions posts the status
//   line payload to the hook server (see `claudeStatusLineRelay` in core).
//   The last reading is kept on disk, so the bar has something to show after
//   a restart, before a session replies again.
// - Codex: `codex app-server` is started for a moment and asked
//   `account/rateLimits/read`, at most every few minutes. It only reads.

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseClaudeStatusLineUsage, parseCodexRateLimits, parseVendorUsage, sessionEnv, type VendorId, type VendorUsage } from '@oyakata/core'

const CODEX_TIMEOUT_MS = 20_000
/** Codex is asked again only after this long, unless the user presses refresh. */
const CODEX_MAX_AGE_MS = 5 * 60_000
/** A refresh press is not repeated more often than this. */
const CODEX_MIN_GAP_MS = 10_000

let file = ''
const readings = new Map<VendorId, VendorUsage>()
let onChange: (list: VendorUsage[]) => void = () => {}

/** Loads the last readings from `folder` and says where changes go. */
export function startUsage(folder: string, changed: (list: VendorUsage[]) => void): void {
  file = join(folder, 'usage.json')
  onChange = changed
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(raw)) {
      for (const r of raw) {
        const u = parseVendorUsage(r)
        if (u) readings.set(u.vendor, u)
      }
    }
  } catch {
    // Nothing saved yet.
  }
}

function list(): VendorUsage[] {
  return [...readings.values()]
}

function save(): void {
  if (!file) return
  try {
    writeFileSync(file, JSON.stringify(list()), 'utf8')
  } catch (err) {
    console.error('Could not save usage:', err)
  }
}

function store(u: VendorUsage): void {
  readings.set(u.vendor, u)
  save()
  onChange(list())
}

/** A Claude Code status line payload arrived. Payloads without usage are ignored. */
export function recordClaudeStatusLine(payload: unknown): void {
  const u = parseClaudeStatusLineUsage(payload, Date.now())
  if (!u) return
  const old = readings.get('claude')
  // The status line runs often; only a change is saved and sent.
  if (old && old.state === 'ok' && JSON.stringify(old.windows) === JSON.stringify(u.windows)) {
    old.readAt = u.readAt
    return
  }
  store(u)
}

/**
 * The readings for the bar. Codex is asked again when its reading is old (or
 * on `force`); `commands` says how each CLI is started, and a vendor without
 * a command is not asked. A fixture file can stand in for live readings
 * (`OYAKATA_USAGE_FIXTURE`, for the screen checks).
 */
export async function readUsage(commands: Partial<Record<VendorId, string>>, force: boolean): Promise<VendorUsage[]> {
  const fixture = process.env.OYAKATA_USAGE_FIXTURE
  if (fixture) return fixtureReadings(fixture)
  const codex = commands.codex?.trim()
  if (codex) {
    codexCommand = codex
    const old = readings.get('codex')
    const age = old ? Date.now() - old.readAt : Infinity
    if (age > CODEX_MAX_AGE_MS || (force && age > CODEX_MIN_GAP_MS)) store(await readCodex(codex))
  }
  return list()
}

/** The Codex command the bar last asked with. */
let codexCommand = ''

/** A Codex session finished a turn: its usage has moved, so read it again (at most once a minute). */
export function codexTurnEnded(): void {
  const old = readings.get('codex')
  if (!codexCommand || process.env.OYAKATA_USAGE_FIXTURE || (old && Date.now() - old.readAt < 60_000)) return
  void readCodex(codexCommand).then(store)
}

function fixtureReadings(path: string): VendorUsage[] {
  if (!existsSync(path)) return []
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    const now = Date.now()
    // Times in the fixture are relative to now, so the picture does not age.
    return (Array.isArray(raw) ? raw : []).flatMap((r) => {
      const u = parseVendorUsage({ ...r, readAt: now + (r?.readAt ?? 0) })
      if (!u) return []
      u.windows = u.windows.map((w) => ({ ...w, resetsAt: w.resetsAt === null ? null : now + w.resetsAt }))
      return [u]
    })
  } catch {
    return []
  }
}

let codexRun: Promise<VendorUsage> | null = null

/** Asks `codex app-server` once; concurrent asks share one run. */
function readCodex(command: string): Promise<VendorUsage> {
  codexRun ??= askCodex(command).finally(() => {
    codexRun = null
  })
  return codexRun
}

function askCodex(command: string): Promise<VendorUsage> {
  const unavailable = (detail: string): VendorUsage => {
    const old = readings.get('codex')
    // Keep the last numbers on screen, marked as not current.
    return { vendor: 'codex', state: 'unavailable', windows: old?.windows ?? [], readAt: Date.now(), detail, ...(old?.plan ? { plan: old.plan } : {}) }
  }
  return new Promise((resolve) => {
    // The user's shell resolves the command as for sessions (npm shims on Windows need one).
    const line = `${command} app-server`
    const child =
      process.platform === 'win32'
        ? spawn(line, { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: sessionEnv(process.env) })
        : spawn(process.env.SHELL || '/bin/sh', ['-l', '-c', `exec ${line}`], { stdio: ['pipe', 'pipe', 'ignore'], env: sessionEnv(process.env) })
    let done = false
    let buf = ''
    let account: unknown = undefined
    let limits: unknown = undefined
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      // Codex exits when its input closes; this also ends the shell around it.
      child.stdin.end()
      resolve(u)
    }
    const timer = setTimeout(() => finish(unavailable('Codex did not answer in time.')), CODEX_TIMEOUT_MS)
    const send = (m: unknown) => {
      if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify(m)}\n`)
    }
    child.on('error', () => finish(unavailable('Codex could not be started.')))
    child.on('exit', () => finish(unavailable('Codex stopped before answering.')))
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buf += chunk
      if (buf.length > 4_000_000) return finish(unavailable('Codex sent too much.'))
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const text = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let msg: { id?: unknown; result?: unknown; error?: unknown }
        try {
          msg = JSON.parse(text)
        } catch {
          continue
        }
        if (msg.id === 1) {
          send({ method: 'initialized' })
          send({ id: 2, method: 'account/read', params: {} })
          send({ id: 3, method: 'account/rateLimits/read' })
        } else if (msg.id === 2) {
          account = msg.error ? null : msg.result
        } else if (msg.id === 3) {
          limits = msg.error ? null : msg.result
        }
        if (account !== undefined && limits !== undefined) {
          // A signed-out Codex answers the rate limit question with an error.
          finish(parseCodexRateLimits(limits, account, Date.now()))
        }
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'oyakata', title: 'Oyakata', version: '0' } } })
  })
}
