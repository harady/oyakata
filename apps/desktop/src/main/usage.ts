// Subscription usage for the usage bar.
//
// - Claude Code: the status line relay of Oyakata's sessions posts the status
//   line payload to the hook server (see `claudeStatusLineRelay` in core).
//   The last reading is kept on disk, so the bar has something to show after
//   a restart, before a session replies again. Its own `claude -p "/usage"` is
//   also asked now and then (claudeUsage.ts), which adds the windows no status
//   line carries (a model's week) and reads while no session is running.
// - Codex: `codex app-server` is started for a moment and asked
//   `account/rateLimits/read`. It only reads.
// - Antigravity: its CLI reports quota to the foreground workbench.
// - Grok Build: its billing (cli-chat-proxy.grok.com/v1/billing), asked with the token Grok Build
//   saved (~/.grok/auth.json). The token goes only there.
// - Claude Code's plan: named as `claude auth status --text` names it.
//
// When Codex, Antigravity and Grok Build are asked is in usageSources.ts.

import { net } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { claudePlanText, signInAnswer } from './agentCheck'
import { agySaidSignedOut, askAgy } from './agyUsage'
import { askClaude } from './claudeUsage'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { isTestRun, runHidden } from './hiddenRun'
import { USAGE_SOURCES, usageAsker, type AskedVendor } from './usageSources'
import { claudePlanName, claudeReadingIsNew, keepClaudeWindows, parseClaudeStatusLineUsage, parseCodexRateLimits, parseGrokBilling, parseVendorUsage, sessionEnv, vendorById, type UsageWindow, type VendorId, type VendorUsage } from '@oyakata/core'
import { grokHome } from './vendorHome.ts'

const CODEX_TIMEOUT_MS = 20_000
/** How long Codex is given to end once its input is closed, before it is stopped. */
const CODEX_END_WAIT_MS = 3_000

let file = ''
/** Where the app keeps its data: the CLI readings run there, in no project. */
let dataFolder = ''
const readings = new Map<VendorId, VendorUsage>()
let onChange: (list: VendorUsage[]) => void = () => {}

/** Loads the last readings from `folder` and says where changes go. */
export function startUsage(folder: string, changed: (list: VendorUsage[]) => void): void {
  file = join(folder, 'usage.json')
  dataFolder = folder
  onChange = changed
  try {
    const raw: unknown = readJsonKeepingUnreadable(file)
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
    writeFileInPlaceSync(file, JSON.stringify(list()))
  } catch (err) {
    console.error('Could not save usage:', err)
  }
}

function store(u: VendorUsage): void {
  readings.set(u.vendor, u)
  save()
  onChange(list())
}

/** The usage each session's status line said last (see claudeReadingIsNew). */
const lastClaudeWindows = new Map<string, UsageWindow[]>()
/** When a session's status line last said any usage: the reading is current while sessions keep saying it. */
let claudeSpokeAt = 0

/** A Claude Code status line payload arrived. Payloads without usage are ignored. */
export function recordClaudeStatusLine(payload: unknown, sessionId = ''): void {
  const u = parseClaudeStatusLineUsage(payload, Date.now())
  if (!u) return
  const old = readings.get('claude')
  // A session idle since before a reset repeats its old numbers: only what a session changes is news.
  if (sessionId) {
    const news = claudeReadingIsNew(old, lastClaudeWindows.get(sessionId), u.windows, u.readAt, claudeSpokeAt)
    lastClaudeWindows.set(sessionId, u.windows)
    claudeSpokeAt = u.readAt
    if (!news) return
  }
  // What only `/usage` says (a model's week) stays beside the windows the status line says.
  const windows = keepClaudeWindows(u.windows, old, u.readAt)
  // The status line runs often; only a change is saved and sent. The time of the reading stays: a
  // number repeated is not read again (the bar says how long ago it was read).
  if (old && old.state === 'ok' && JSON.stringify(old.windows) === JSON.stringify(windows)) return
  // The plan comes from the sign-in record, not the status line.
  store(old?.plan ? { ...u, windows, plan: old.plan } : { ...u, windows })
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

const ask = usageAsker(
  {
    // What `/usage` leaves out (a failed reading, a changed wording) keeps the status line's numbers.
    claude: {
      read: async (command, inFront) => {
        const reading = await askClaude(command, dataFolder || process.cwd(), inFront)
        const plan = readings.get('claude')?.plan
        const old = readings.get('claude')
        return reading ? { ...reading, windows: keepClaudeWindows(reading.windows, old, reading.readAt), ...(plan ? { plan } : {}) } : null
      },
    },
    antigravity: {
      read: async (command, inFront) => {
        const reading = await askAgy(command, inFront)
        return reading?.state === 'unavailable' ? stale('antigravity', 'The last reading could not be taken.') : reading
      },
      waitsForPress: agySaidSignedOut,
    },
    codex: { read: (command) => askCodex(command) },
    grok: { read: () => readGrok() },
  },
  (vendor) => readings.get(vendor)?.readAt,
  store,
)

/**
 * The readings for the bar, asking first the vendors whose turn it is (usageSources.ts; `force` is a
 * press of refresh). `commands` says how each CLI is started, and a vendor without a command is
 * not asked. A fixture file can stand in for live readings
 * (`OYAKATA_USAGE_FIXTURE`, for the screen checks).
 */
export async function readUsage(
  commands: Partial<Record<VendorId, string>>,
  force: boolean,
  foreground: () => boolean,
  refreshAgy: boolean,
): Promise<VendorUsage[]> {
  const fixture = process.env.OYAKATA_USAGE_FIXTURE
  if (fixture) return fixtureReadings(fixture)
  // A test run asks only stand-ins, never an agent's own CLI or its sign-in (see isTestRun).
  const own = (vendor: VendorId, command: string | undefined) => isTestRun() && command === vendorById(vendor).command
  const waits: Promise<void>[] = []
  for (const source of Object.values(USAGE_SOURCES)) {
    const command = commands[source.vendor]?.trim()
    // Where none is asked in a test run, it is because its home folder is the user's: stand-ins have no sign-in of their own.
    if (!command || (source.inTests === 'never' ? isTestRun() : own(source.vendor, command))) continue
    if (source.vendor === 'codex') codexCommand = command
    const pressed = force || (source.vendor === 'antigravity' && refreshAgy)
    const run = ask(source.vendor, command, pressed ? 'onPress' : 'onItsOwn', foreground)
    if (run && source.waited) waits.push(run)
  }
  await Promise.all(waits)
  // Claude Code's plan, as its sign-in check says it, beside the usage its sessions report.
  const claude = readings.get('claude')
  const claudeCommand = own('claude', commands.claude?.trim()) ? undefined : commands.claude?.trim()
  const plan = claudeCommand ? await claudePlan(claudeCommand) : undefined
  // Before any session replied, the plan shows with "after a reply".
  if (plan && claude?.plan !== plan) store(claude ? { ...claude, plan } : { vendor: 'claude', state: 'waiting', windows: [], readAt: Date.now(), plan })
  return list()
}

/** The last reading of a vendor, marked as not current, when a new one cannot be had. */
function stale(vendor: AskedVendor, detail: string): VendorUsage {
  const old = readings.get(vendor)
  return { vendor, state: 'unavailable', windows: old?.windows ?? [], readAt: Date.now(), detail, ...(old?.plan ? { plan: old.plan } : {}) }
}

/**
 * Claude Code's plan, in the words of `claude auth status --text`; when that has no name to give (an
 * older version, or a changed wording), from the subscription and tier of the sign-in check, whose
 * answer is shared. Its sign-in record is never read.
 */
async function claudePlan(command: string): Promise<string | undefined> {
  try {
    const status = JSON.parse(await signInAnswer('claude', command)) as { subscriptionType?: unknown; planTier?: unknown }
    // Signed out, or not on a subscription: there is no plan to name, so nothing more is run.
    if (typeof status.subscriptionType !== 'string' || !status.subscriptionType) return undefined
    return (await claudePlanText(command)) ?? claudePlanName(status.subscriptionType, status.planTier)
  } catch {
    return undefined
  }
}

/** Grok's own billing, which Grok Build itself asks for what it shows of its use. */
const GROK_BILLING = 'https://cli-chat-proxy.grok.com/v1/billing'

/**
 * Grok's usage, from its billing, as Grok Build shows it: asked with the token Grok Build saved
 * when the user signed in (`~/.grok/auth.json`, or under GROK_HOME), sent only to Grok's own
 * billing. The token is read for each reading and never kept, logged or put in what is shown,
 * errors included. Null when Grok Build has no sign-in saved here.
 */
async function readGrok(): Promise<VendorUsage | null> {
  let token = ''
  let userId = ''
  try {
    const all = JSON.parse(readFileSync(join(grokHome(), 'auth.json'), 'utf8')) as Record<string, { key?: unknown; user_id?: unknown }>
    const issuer = Object.keys(all).find((k) => k === 'https://auth.x.ai' || k.startsWith('https://auth.x.ai::')) ?? Object.keys(all)[0]
    const entry = issuer ? all[issuer] : undefined
    token = typeof entry?.key === 'string' ? entry.key : ''
    userId = typeof entry?.user_id === 'string' ? entry.user_id : ''
  } catch {
    return null
  }
  if (!token) return { vendor: 'grok', state: 'signed-out', windows: [], readAt: Date.now() }
  const ask = async (url: string): Promise<{ status: number; body: unknown }> => {
    // net.fetch, not fetch: it goes by the proxy the computer names, as the rest of the app does.
    const res = await net.fetch(url, {
      headers: { Authorization: `Bearer ${token}`, 'X-XAI-Token-Auth': 'xai-grok-cli', Accept: 'application/json', ...(userId ? { 'x-userid': userId } : {}) },
      signal: AbortSignal.timeout(10_000),
    })
    return { status: res.status, body: res.ok ? await res.json().catch(() => null) : null }
  }
  try {
    let answer = await ask(`${GROK_BILLING}?format=credits`)
    if (answer.status === 401 || answer.status === 403) return { vendor: 'grok', state: 'signed-out', windows: [], readAt: Date.now() }
    let u = answer.body ? parseGrokBilling(answer.body, Date.now()) : null
    if (!u || u.state !== 'ok') {
      answer = await ask(GROK_BILLING)
      if (answer.body) u = parseGrokBilling(answer.body, Date.now())
    }
    return u ?? stale('grok', 'Grok did not say its usage.')
  } catch {
    // Said without the request, which holds the token.
    return stale('grok', 'Grok could not be reached.')
  } finally {
    token = ''
  }
}

/** The Codex command the bar last asked with. */
let codexCommand = ''

/** A Codex session finished a turn: its usage has moved, so read it again (not too often: usageSources.ts). */
export function codexTurnEnded(): void {
  if (!codexCommand || process.env.OYAKATA_USAGE_FIXTURE) return
  void ask('codex', codexCommand, 'afterTurn', () => false)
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

/** Asks `codex app-server` once. */
function askCodex(command: string): Promise<VendorUsage> {
  const unavailable = (detail: string) => stale('codex', detail)
  return new Promise((resolve) => {
    // The user's shell resolves the command as for sessions (npm shims on Windows need one).
    const child = runHidden(`${command} app-server`, { input: true, env: sessionEnv(process.env) })
    let exited = false
    child.onExit(() => {
      exited = true
    })
    let done = false
    let buf = ''
    let account: unknown = undefined
    let limits: unknown = undefined
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      // Codex exits when its input closes; this also ends the shell around it. One that does not
      // (stuck, or a stand-in) is stopped after a while.
      child.end()
      setTimeout(() => {
        if (!exited) child.kill()
      }, CODEX_END_WAIT_MS).unref()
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
