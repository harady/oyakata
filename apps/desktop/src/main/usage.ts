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
// - Antigravity: a chat of it that is open and at rest is asked, else its CLI, for the foreground
//   workbench (agyUsage.ts).
// - Grok Build: its billing (cli-chat-proxy.grok.com/v1/billing), asked with the token Grok Build
//   saved (~/.grok/auth.json). The token goes only there.
// - GitHub Copilot: its CLI is asked the same way, for the month (copilotUsage.ts).
// - Claude Code's plan: named as `claude auth status --text` names it.
//
// An account beside an agent's usual one (core's accounts.ts) is read the same way, with its folder
// named to the CLI, and kept on its own.
//
// When Codex, Antigravity, GitHub Copilot and Grok Build are asked is in usageSources.ts.

import { StringDecoder } from 'node:string_decoder'
import { net } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountSignInAnswer, claudePlanText, signInAnswer } from './agentCheck'
import { agySaidSignedOut, askAgy, askAgyChat } from './agyUsage'
import { askClaude } from './claudeUsage'
import { askCopilot } from './copilotUsage'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { isTestRun, runHidden } from './hiddenRun'
import { USAGE_SOURCES, usageAsker, usageRestores, type AskedVendor } from './usageSources'
import { accountEnv, accountKey, claudePlanName, codexAccountOf, claudeReadingIsNew, claudeReadingLost, keepClaudeWindows, parseClaudeStatusLineUsage, parseCodexRateLimits, parseGrokBilling, parseVendorUsage, sessionEnv, staleUsage, usageKey, vendorById, type UsageWindow, type VendorId, type VendorUsage } from '@oyakata/core'
import { accountHomes, grokHome, onAccountHomes } from './vendorHome.ts'

const CODEX_TIMEOUT_MS = 20_000
/** How long Codex is given to end once its input is closed, before it is stopped. */
const CODEX_END_WAIT_MS = 3_000

let file = ''
/** Where the app keeps its data: the CLI readings run there, in no project. */
let dataFolder = ''
/** By usageKey: each agent's usual account, and each of its others. */
const readings = new Map<string, VendorUsage>()
let onChange: (list: VendorUsage[]) => void = () => {}

/** The last reading of an agent's usual account, if any. */
export function usageOf(vendor: VendorId): VendorUsage | undefined {
  return readings.get(usageKey(vendor))
}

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
        if (u) readings.set(usageKey(u.vendor, u.account), u)
      }
    }
  } catch {
    // Nothing saved yet.
  }
}

/** The usual accounts first. */
function list(): VendorUsage[] {
  const all = [...readings.values()]
  return [...all.filter((u) => !u.account), ...all.filter((u) => u.account)]
}

// An account no setting and no session names any more: what it last said goes too.
onAccountHomes(() => {
  const known = new Set([...accountHomes().claude, ...accountHomes().codex].map(accountKey))
  const gone = [...readings].filter(([, u]) => u.account && !known.has(accountKey(u.account)))
  if (!gone.length) return
  for (const [key] of gone) readings.delete(key)
  save()
  onChange(list())
})

function save(): void {
  if (!file) return
  try {
    writeFileInPlaceSync(file, JSON.stringify(list()), { backup: false, flush: false })
  } catch (err) {
    console.error('Could not save usage:', err)
  }
}

function store(u: VendorUsage): void {
  readings.set(usageKey(u.vendor, u.account), u)
  save()
  onChange(list())
}

/** The usage each session's status line said last (see claudeReadingIsNew). */
const lastClaudeWindows = new Map<string, UsageWindow[]>()
/** When a session's status line last said any usage, by account: the reading is current while its sessions keep saying it. */
const claudeSpokeAt = new Map<string, number>()

/** A Claude Code status line payload arrived, from a session of `account` (unset: the usual one). Payloads without usage are ignored. */
export function recordClaudeStatusLine(payload: unknown, sessionId = '', account?: string): void {
  const said = parseClaudeStatusLineUsage(payload, Date.now())
  if (!said) return
  const u: VendorUsage = account ? { ...said, account } : said
  const key = usageKey('claude', account)
  const old = readings.get(key)
  // A session idle since before a reset repeats its old numbers: only what a session changes is news.
  if (sessionId) {
    const news = claudeReadingIsNew(old, lastClaudeWindows.get(sessionId), u.windows, u.readAt, claudeSpokeAt.get(key) ?? 0)
    lastClaudeWindows.set(sessionId, u.windows)
    claudeSpokeAt.set(key, u.readAt)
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
 * say, stays as it was read. `account`: the one its session runs with (unset: the usual one).
 */
export function recordCodexRateLimits(rateLimits: unknown, account?: string): void {
  const said = parseCodexRateLimits({ rateLimits }, null, Date.now())
  if (said.state !== 'ok') return
  const u: VendorUsage = account ? { ...said, account } : said
  const old = readings.get(usageKey('codex', account))
  if (old && old.state === 'ok' && JSON.stringify(old.windows) === JSON.stringify(u.windows)) {
    old.readAt = u.readAt
    return
  }
  // Nor does it say the resets the account holds: those stay as read too.
  store({ ...u, ...(old?.plan ? { plan: old.plan } : {}), ...(old?.resetCredits ? { resetCredits: old.resetCredits } : {}) })
}

/** Claude Code takes a while to say its usage: its accounts are asked one after another, not at once. */
let claudeTurn: Promise<unknown> = Promise.resolve()

/**
 * Claude Code's usage with another account. Its sign-in is asked first (the usual one's is asked by
 * the screens), so one not signed in says so; its plan's name is in the same answer.
 */
async function readClaudeAccount(command: string, inFront: () => boolean, account: string): Promise<VendorUsage | null> {
  if (!inFront()) return null
  const signIn = await claudeSignIn(() => accountSignInAnswer('claude', command, account), command, account)
  if (signIn.signedOut) return { vendor: 'claude', state: 'signed-out', windows: [], readAt: Date.now() }
  const reading = await askClaude(command, dataFolder || process.cwd(), inFront, account)
  const old = readings.get(usageKey('claude', account))
  const plan = signIn.plan ?? old?.plan
  if (reading) return { ...reading, windows: keepClaudeWindows(reading.windows, old, reading.readAt), ...(plan ? { plan } : {}) }
  const lost = lostClaude(inFront, account)
  if (lost) return lost
  // Signed in, with nothing said yet: no longer "not signed in".
  return old?.windows.length ? null : { vendor: 'claude', state: 'waiting', windows: [], readAt: Date.now(), ...(plan ? { plan } : {}) }
}

/** Claude Code's last reading marked as not current, when `/usage` gave none and its sessions have said none lately; else null. */
function lostClaude(inFront: () => boolean, account?: string): VendorUsage | null {
  const key = usageKey('claude', account)
  // Not asked while no window is in front (see askClaude): nothing was found out.
  if (!inFront() || !claudeReadingLost(readings.get(key), Date.now(), claudeSpokeAt.get(key) ?? 0)) return null
  return stale('claude', 'The last reading could not be taken.', account)
}

const ask = usageAsker(
  {
    // What `/usage` leaves out (a failed reading, a changed wording) keeps the status line's numbers.
    claude: {
      read: async (command, inFront, account) => {
        if (account) {
          const run = claudeTurn.then(() => readClaudeAccount(command, inFront, account))
          claudeTurn = run.catch(() => {})
          return run
        }
        const reading = await askClaude(command, dataFolder || process.cwd(), inFront)
        const plan = readings.get('claude')?.plan
        const old = readings.get('claude')
        return reading ? { ...reading, windows: keepClaudeWindows(reading.windows, old, reading.readAt), ...(plan ? { plan } : {}) } : lostClaude(inFront)
      },
    },
    antigravity: {
      read: async (command, inFront) => {
        const reading = (await askAgyChat()) ?? (await askAgy(command, inFront))
        return reading?.state === 'unavailable' ? stale('antigravity', 'The last reading could not be taken.') : reading
      },
      waitsForPress: agySaidSignedOut,
    },
    codex: { read: (command, _inFront, account) => askCodex(command, account) },
    copilot: {
      read: async (command) => {
        const reading = await askCopilot(command)
        return reading?.state === 'unavailable' ? stale('copilot', reading.detail ?? 'The last reading could not be taken.') : reading
      },
    },
    grok: { read: () => readGrok() },
  },
  (vendor, account) => {
    const reading = readings.get(usageKey(vendor, account))
    return reading?.failedAt ?? reading?.readAt
  },
  store,
)

/**
 * The readings for the bar, asking first the vendors whose turn it is (usageSources.ts; `force` is a
 * press of refresh). `commands` says how each CLI is started, and a vendor without a command is
 * not asked. `accounts` are the folders of the agents' accounts beside the usual ones. A fixture
 * file can stand in for live readings
 * (`OYAKATA_USAGE_FIXTURE`, for the screen checks).
 */
export async function readUsage(
  commands: Partial<Record<VendorId, string>>,
  force: boolean,
  foreground: () => boolean,
  refreshAgy: boolean,
  accounts?: Partial<Record<VendorId, string[]>>,
  hidden: readonly VendorId[] = [],
): Promise<VendorUsage[]> {
  // Only the bar sends the complete account selection, even when empty. A snapshot
  // request from the context menu must leave the bar's selection alone.
  if (accounts) barSelection = { commands, accounts }
  const selected = (vendor: VendorId, account?: string) => !accounts ||
    (barSelection?.commands[vendor] === commands[vendor] && (!account || barSelection?.accounts[vendor]?.includes(account)))
  const fixture = process.env.OYAKATA_USAGE_FIXTURE
  if (fixture) return fixtureReadings(fixture)
  // A test run asks only stand-ins, never an agent's own CLI or its sign-in (see isTestRun).
  const own = (vendor: VendorId, command: string | undefined) => isTestRun() && command === vendorById(vendor).command
  const waits: Promise<void>[] = []
  for (const source of Object.values(USAGE_SOURCES)) {
    const command = commands[source.vendor]?.trim()
    const restored = accounts && restoredOnBar(source.vendor, hidden.includes(source.vendor), command)
    // Where none is asked in a test run, it is because its home folder is the user's: stand-ins have no sign-in of their own.
    if (!command || (source.inTests === 'never' ? isTestRun() : own(source.vendor, command))) continue
    const pressed = force || restored || (source.vendor === 'antigravity' && refreshAgy)
    for (const account of [undefined, ...(accounts?.[source.vendor] ?? [])]) {
      const run = ask(source.vendor, command, pressed ? 'onPress' : 'onItsOwn', () => !!selected(source.vendor, account) && foreground(), account)
      if (run && source.waited) waits.push(run)
    }
  }
  await Promise.all(waits)
  // Claude Code's plan, as its sign-in check says it, beside the usage its sessions report.
  const claudeCommand = own('claude', commands.claude?.trim()) ? undefined : commands.claude?.trim()
  const { plan } = claudeCommand && selected('claude') ? await claudeSignIn(() => signInAnswer('claude', claudeCommand), claudeCommand) : { plan: undefined }
  // Looked up after the wait above: usage may have been read during it.
  const claude = readings.get('claude')
  // Before any session replied, the plan shows with "after a reply".
  if (plan && claude?.plan !== plan) store(claude ? { ...claude, plan } : { vendor: 'claude', state: 'waiting', windows: [], readAt: Date.now(), plan })
  return list()
}

/** The last reading of a vendor, marked as not current, when a new one cannot be had. */
function stale(vendor: AskedVendor, detail: string, account?: string): VendorUsage {
  const old = readings.get(usageKey(vendor, account))
  if (old?.windows.length) return staleUsage(old, Date.now(), detail)
  return { vendor, state: 'unavailable', windows: [], readAt: Date.now(), detail, ...(old?.plan ? { plan: old.plan } : {}) }
}

/**
 * Whether Claude Code is signed out, and its plan: in the words of `claude auth status --text`; when that has no name to give (an
 * older version, or a changed wording), from the subscription and tier of the sign-in check, whose
 * answer is shared. Its sign-in record is never read.
 */
async function claudeSignIn(answer: () => Promise<string>, command: string, account?: string): Promise<{ signedOut?: boolean; plan?: string }> {
  try {
    const status = JSON.parse(await answer()) as { loggedIn?: unknown; subscriptionType?: unknown; planTier?: unknown }
    // Signed out, or not on a subscription: there is no plan to name, so nothing more is run.
    if (typeof status.subscriptionType !== 'string' || !status.subscriptionType) return { signedOut: status.loggedIn === false }
    return { plan: (await claudePlanText(command, account)) ?? claudePlanName(status.subscriptionType, status.planTier) }
  } catch {
    return {}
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

const restoredOnBar = usageRestores()

/** The latest bar selection, shared by the agent reads that can outlive a refresh. */
let barSelection: {
  commands: Partial<Record<VendorId, string>>
  accounts: Partial<Record<VendorId, string[]>>
} | undefined

/** A Codex session finished a turn: the usage of its account has moved, so read it again (not too often: usageSources.ts). */
export function codexTurnEnded(account?: string): void {
  const codexCommand = barSelection?.commands.codex
  if (account && !barSelection?.accounts.codex?.some((folder) => accountKey(folder) === accountKey(account))) return
  if (!codexCommand || process.env.OYAKATA_USAGE_FIXTURE || (isTestRun() && codexCommand === vendorById('codex').command)) return
  void ask('codex', codexCommand, 'afterTurn', () => false, account)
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

/**
 * Who was signed in to Codex at each reading, by usageKey: a reset is used only for the account the
 * reading shown was of (see codexResetCredit.ts). Kept in memory only, as a digest of what Codex names.
 */
const codexWho = new Map<string, string | null>()

/** Who Codex's answers to `account/rateLimits/read` and `account/read` name, as a digest; null when they name nobody. */
export function codexWhoOf(limits: unknown, signIn: unknown): string | null {
  const named = codexAccountOf(limits, signIn)
  return named === null ? null : createHash('sha256').update(named).digest('hex').slice(0, 32)
}

/** Who was signed in at the last reading of `account` (null: Codex named nobody); undefined when none was read since the app started. */
export function codexWhoRead(account?: string): string | null | undefined {
  return codexWho.get(usageKey('codex', account))
}

/** Where the app keeps its data. */
export const usageFolder = (): string => dataFolder

/** Answers to `account/rateLimits/read` and `account/read` of `account` asked for elsewhere (codexResetCredit.ts), kept as a reading. */
export function keepCodexReading(result: unknown, account: string | undefined, signIn: unknown): void {
  const said = parseCodexRateLimits(result, null, Date.now())
  if (said.state !== 'ok') return
  codexWho.set(usageKey('codex', account), codexWhoOf(result, signIn))
  const old = readings.get(usageKey('codex', account))
  store({ ...said, ...(account ? { account } : {}), ...(!said.plan && old?.plan ? { plan: old.plan } : {}) })
}

/** Asks `codex app-server` once, with the folder of `account` (unset: the usual one). */
function askCodex(command: string, account?: string): Promise<VendorUsage> {
  const unavailable = (detail: string) => stale('codex', detail, account)
  return new Promise((resolve) => {
    // The user's shell resolves the command as for sessions (npm shims on Windows need one).
    const child = runHidden(`${command} app-server`, { input: true, env: { ...sessionEnv(process.env), ...accountEnv('codex', account) } })
    let exited = false
    child.onExit(() => {
      exited = true
    })
    let done = false
    let buf = ''
    let signIn: unknown = undefined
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
    const text = new StringDecoder('utf8')
    child.onData((data) => {
      buf += text.write(data)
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
          signIn = msg.error ? null : msg.result
        } else if (msg.id === 3) {
          limits = msg.error ? null : msg.result
        }
        if (signIn !== undefined && limits !== undefined) {
          if (limits) codexWho.set(usageKey('codex', account), codexWhoOf(limits, signIn))
          // A signed-out Codex answers the rate limit question with an error.
          const reading = parseCodexRateLimits(limits, signIn, Date.now())
          finish(reading.state === 'unavailable' ? unavailable('The last reading could not be taken.') : reading)
        }
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'oyakata', title: 'Oyakata', version: '0' } } })
  })
}
