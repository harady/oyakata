// Subscription usage for the usage bar.
//
// - Claude Code: the status line relay of Oyakata's sessions posts the status
//   line payload to the hook server (see `claudeStatusLineRelay` in core).
//   The last reading is kept on disk, so the bar has something to show after
//   a restart, before a session replies again.
// - Codex: `codex app-server` is started for a moment and asked
//   `account/rateLimits/read`, at most every few minutes. It only reads.
// - Antigravity: `agy -p /usage --output-format json`, at most every 15 minutes.
// - Grok Build: `grok usage --json`, at most every 15 minutes. Its CLI does not give it yet
//   (it says to use /usage in Grok); until it does, the bar says the usage cannot be told.
// - Claude Code's plan: from `claude auth status`, the answer of its sign-in check.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { signInAnswer } from './agentCheck'
import { isTestRun, runHidden } from './hiddenRun'
import { claudePlanName, parseAgyUsage, parseClaudeStatusLineUsage, parseCodexRateLimits, parseGrokBilling, parseVendorUsage, sessionEnv, vendorById, type VendorId, type VendorUsage } from '@oyakata/core'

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
  // The plan comes from the sign-in record, not the status line.
  store(old?.plan ? { ...u, plan: old.plan } : u)
}

/**
 * Codex's limits, as a running app-server says them after a turn (`account/rateLimits/updated`):
 * kept like the ones it is asked for, so the bar shows the newest. Its plan, which this does not
 * say, stays as it was read.
 */
export function recordCodexRateLimits(rateLimits: unknown): void {
  const u = parseCodexRateLimits({ rateLimits }, null, Date.now())
  if (u.state !== 'ok') return
  const old = readings.get('codex')
  if (old && old.state === 'ok' && JSON.stringify(old.windows) === JSON.stringify(u.windows)) {
    old.readAt = u.readAt
    return
  }
  store(old?.plan ? { ...u, plan: old.plan } : u)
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
  const due = (vendor: VendorId, maxAge: number) => {
    const old = readings.get(vendor)
    const age = old ? Date.now() - old.readAt : Infinity
    return age > maxAge || (force && age > CODEX_MIN_GAP_MS)
  }
  // A test run asks only stand-ins, never an agent's own CLI or its sign-in (see isTestRun).
  const own = (vendor: VendorId, command: string | undefined) => isTestRun() && command === vendorById(vendor).command
  const codex = own('codex', commands.codex?.trim()) ? undefined : commands.codex?.trim()
  const agy = own('antigravity', commands.antigravity?.trim()) ? undefined : commands.antigravity?.trim()
  const asks: Promise<void>[] = []
  if (codex) {
    codexCommand = codex
    if (due('codex', CODEX_MAX_AGE_MS)) asks.push(readCodex(codex).then(store))
  }
  if (agy && due('antigravity', OTHERS_MAX_AGE_MS)) asks.push(readAgy(agy).then(store))
  const grok = own('grok', commands.grok?.trim()) ? undefined : commands.grok?.trim()
  if (grok && due('grok', OTHERS_MAX_AGE_MS)) asks.push(readGrok(grok).then(store))
  await Promise.all(asks)
  // Claude Code's plan, as its sign-in check says it, beside the usage its sessions report.
  const claude = readings.get('claude')
  const claudeCommand = own('claude', commands.claude?.trim()) ? undefined : commands.claude?.trim()
  const plan = claudeCommand ? await claudePlan(claudeCommand) : undefined
  // Before any session replied, the plan shows with "after a reply".
  if (plan && claude?.plan !== plan) store(claude ? { ...claude, plan } : { vendor: 'claude', state: 'waiting', windows: [], readAt: Date.now(), plan })
  return list()
}

/** Antigravity and Grok are asked again only after this long, unless the user presses refresh. */
const OTHERS_MAX_AGE_MS = 15 * 60_000

/** The last reading of a vendor, marked as not current, when a new one cannot be had. */
function stale(vendor: VendorId, detail: string): VendorUsage {
  const old = readings.get(vendor)
  return { vendor, state: 'unavailable', windows: old?.windows ?? [], readAt: Date.now(), detail, ...(old?.plan ? { plan: old.plan } : {}) }
}

/**
 * Claude Code's plan, as `claude auth status` says it (its subscription and plan tier): the same
 * command the sign-in check runs, whose answer is shared. Its sign-in record is never read.
 */
async function claudePlan(command: string): Promise<string | undefined> {
  try {
    const status = JSON.parse(await signInAnswer('claude', command)) as { subscriptionType?: unknown; planTier?: unknown }
    return claudePlanName(status.subscriptionType, status.planTier)
  } catch {
    return undefined
  }
}

/**
 * Antigravity's usage, as `agy -p /usage --output-format json` says it: the CLI itself is asked,
 * unchanged, and its sign-in is never touched. It runs no turn and uses nothing; it runs in a
 * folder of its own, so no project's files are near it.
 */
function readAgy(command: string): Promise<VendorUsage> {
  return new Promise((resolve) => {
    const child = runHidden(`${command} -p /usage --output-format json`, { cwd: tmpdir(), env: sessionEnv(process.env) })
    let out = ''
    let done = false
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(u)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(stale('antigravity', 'Antigravity did not answer in time.'))
    }, 30_000)
    child.onData((chunk) => {
      if (out.length < 1_000_000) out += chunk.toString('utf8')
    })
    child.onExit(() => {
      const u = parseAgyUsage(out, Date.now())
      finish(u.state === 'unavailable' ? stale('antigravity', u.detail ?? 'Antigravity did not say its usage.') : u)
    })
  })
}

/**
 * Grok's usage, as Grok Build's own command says it: `grok usage --json`. Its sign-in is never
 * touched. Its CLI does not give it yet (it says to use /usage in Grok): until it does, the
 * usage cannot be told, and the bar says so.
 */
function readGrok(command: string): Promise<VendorUsage> {
  return new Promise((resolve) => {
    const child = runHidden(`${command} usage --json`, { cwd: tmpdir(), env: sessionEnv(process.env) })
    let out = ''
    let done = false
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(u)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(stale('grok', GROK_NO_ANSWER))
    }, 20_000)
    child.onData((chunk) => {
      if (out.length < 1_000_000) out += chunk.toString('utf8')
    })
    child.onExit(() => {
      const json = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)
      let answer: unknown = null
      try {
        answer = json ? JSON.parse(json) : null
      } catch {
        answer = null
      }
      const u = answer ? parseGrokBilling(answer, Date.now()) : null
      finish(u && u.state !== 'unavailable' ? u : stale('grok', GROK_NO_ANSWER))
    })
  })
}

const GROK_NO_ANSWER = 'Grok Build does not give its usage to other apps yet. Type /usage in Grok to see it.'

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
    const child = runHidden(`${command} app-server`, { input: true, env: sessionEnv(process.env) })
    let done = false
    let buf = ''
    let account: unknown = undefined
    let limits: unknown = undefined
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      // Codex exits when its input closes; this also ends the shell around it.
      child.end()
      resolve(u)
    }
    const timer = setTimeout(() => finish(unavailable('Codex did not answer in time.')), CODEX_TIMEOUT_MS)
    const send = (m: unknown) => {
      if (!done) child.write(`${JSON.stringify(m)}\n`)
    }
    child.onExit(() => finish(unavailable('Codex stopped before answering.')))
    child.onData((data) => {
      buf += data.toString('utf8')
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
