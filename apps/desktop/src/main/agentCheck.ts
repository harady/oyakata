// Checks whether a vendor CLI is installed and signed in, and reads the model
// lists and default settings the vendors keep on disk. Only read-only
// commands are run (`claude auth status`, `codex login status`, `grok models`,
// `agy models`), in the same shell the sessions use, so PATH resolves the
// same way.

import { StringDecoder } from 'node:string_decoder'
import { killTree, withDeadline } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  accountEnv,
  agentReadiness,
  builtInModels,
  claudeDefaultPermission,
  claudeDefaults,
  codexDefaults,
  grokDefaults,
  parseAgyModels,
  parseClaudeAuth,
  parseClaudeModelCatalog,
  parseClaudePlanText,
  parseCodexModelsCache,
  parseGrokModelsCache,
  parseLoginExpiry,
  parseSignIn,
  sessionEnv,
  signInCheckArgs,
  type AgentDefaults,
  type DefaultPermission,
  type ModelChoice,
  type SignInState,
  type VendorId,
  vendorById,
} from '@oyakata/core'
import type { AgentCheck } from '../shared/api'
import { canStart, isTestRun, runHidden } from './hiddenRun'
import { agentInstalled } from './agentPresence'
import { keptAnswers } from './keptAnswers'
import { ownDefaultsOf } from './agentOwnDefaults'
import { lookupLine, readLookup } from './programLookup'
import { claudeHome, codexHome, grokHome } from './vendorHome.ts'

const CHECK_TIMEOUT_MS = 20_000
/** How long a check with no answer in time is told as it is, before the next one to ask runs it again. */
const TIMEOUT_KEPT_MS = 60_000

/** What running the vendor's command told. The files are read again on every check, so changes show up. */
interface Probe {
  installed: boolean | null
  signIn: SignInState
  detail?: string
  /** The check gave no answer in time. */
  timedOut?: true
  /** The command's output, for what it says besides the sign-in. */
  output: string
}

/**
 * Results by vendor and command, until the user asks to check again (or, for Antigravity, they grow
 * old). One with no answer in time is kept only briefly.
 */
const cache = keptAnswers<Probe>()

/**
 * Antigravity's models are what its command answered, not a file it keeps, so a model that came out
 * since shows only when it is asked again: once the answer is this old, a screen that uses the
 * models asks again behind it.
 */
const MODELS_OLD_MS = 30 * 60_000

/** Whether a new answer says more than the one kept: a failed or empty one leaves the models there were. */
function tellsOfModels(probe: Probe): boolean {
  return probe.installed === false || probe.signIn === 'signed-out' || parseAgyModels(probe.output).length > 0
}

/**
 * Runs the check and keeps its result. A timeout says the computer was too busy to answer, not what
 * the agent is, so it is dropped after a while; meanwhile choosing the agent shows it at once.
 */
function probeAndKeep(vendor: VendorId, command: string, key: string, account?: string): Promise<Probe> {
  const result: Promise<Probe> = runProbe(vendor, command, false, account).then((probe) => {
    // A missing executable may appear while the app is open. A miss is cheap to look up again.
    if (probe.installed === false && cache.get(key) === result) cache.delete(key)
    if (probe.timedOut)
      setTimeout(() => {
        if (cache.get(key) === result) cache.delete(key)
      }, TIMEOUT_KEPT_MS).unref()
    return probe
  })
  cache.set(key, result)
  return result
}

/**
 * Agents whose own CLI is run for a check only when the user picks or opens one of them, not to
 * fill a list (`light`): Antigravity's model check can start helpers, so a list only checks whether
 * its program is here.
 */
const RUN_WHEN_CHOSEN: ReadonlySet<VendorId> = new Set<VendorId>(['antigravity'])

/**
 * `cwd` is the session's folder, whose own settings can set a default (Claude Code's project
 * settings). `light`: for a list of the agents, which runs the CLIs of RUN_WHEN_CHOSEN only when
 * they were run for a check already. `account`: the folder of the account asked about (see core's
 * accounts.ts); unset, the usual one.
 */
export async function checkAgent(vendor: VendorId, command: string, force = false, cwd?: string, light = false, account?: string): Promise<AgentCheck> {
  const key = `${vendor}\n${command}${account ? `\n${account}` : ''}`
  if (force) {
    cache.delete(key)
    if (vendor === 'codex') codexLists.delete(codexListKey(command || vendorById('codex').command, account))
  }
  if (force && vendor === 'claude') planNames.delete(planKey(command, account))
  // Not for a list of the agents (`light`), which shows no models.
  const renewing = vendor === 'antigravity' && !light && cache.renew(key, MODELS_OLD_MS, () => runProbe(vendor, command, true), tellsOfModels)
  let result = cache.get(key)
  let notRun = false
  if (!result && light && !force && RUN_WHEN_CHOSEN.has(vendor)) {
    result = agentInstalled(vendor, command).then((installed): Probe => ({ installed, signIn: 'unknown', output: '' }))
    notRun = true
  } else if (!result) {
    result = probeAndKeep(vendor, command, key, account)
  }
  const probe = await result
  // Codex's list is the CLI's own, not the file shared with other Codex programs (see codexCommandModels).
  // It takes a few seconds, so what the check says of sign-in does not wait for it: a row of a list shows
  // no models and does not ask for them, and a menu that does is given the file's list and asked again
  // shortly (`renewing`), by which time the CLI's list is in.
  let codexModels: ModelChoice[] = []
  let codexComing = false
  if (vendor === 'codex' && probe.installed !== false && !light) {
    const asked = codexCommandModels(command || vendorById('codex').command, account)
    const soon = await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), CODEX_LIST_WAIT_MS).unref())])
    codexModels = soon ?? []
    codexComing = soon === null
  }
  const read = readVendorFiles(vendor, probe.output, cwd, codexModels, account)
  const { models } = read
  const defaults = { ...read.defaults, ...ownDefaultsOf(vendor) }
  const check: AgentCheck = { vendor, command, installed: probe.installed, signIn: probe.signIn, readiness: agentReadiness(vendor, probe), models, defaults }
  if (probe.detail) check.detail = probe.detail
  const loginExpiresAt = parseLoginExpiry(vendor, probe.output)
  if (loginExpiresAt !== undefined) check.loginExpiresAt = loginExpiresAt
  if (probe.timedOut) check.timedOut = true
  if (renewing || codexComing) check.renewing = true
  // Its program is here but it was not asked about sign-in: that is "not asked yet", not "could not tell".
  if (notRun && probe.installed !== false) check.notRun = true
  return check
}

/**
 * The first line of what an agent says to `--version`. Diagnostics skip agents that run only
 * when chosen. The New session page can ask for the one the person just chose.
 */
export async function agentVersion(vendor: VendorId, command: string, chosen = false): Promise<string> {
  if (!command || (!chosen && RUN_WHEN_CHOSEN.has(vendor)) || (isTestRun() && command === vendorById(vendor).command) || !canStart(command)) return ''
  const { output, code, timedOut } = await runAgentCommand(`${command} --version`)
  if (timedOut || code !== 0 || looksNotFound(output, code)) return ''
  return output.split(/\r?\n/).find((line) => line.trim())?.trim().slice(0, 120) ?? ''
}

/** What the vendor's sign-in check printed (`claude auth status`, say), shared with the checks: '' when it did not run. */
export async function signInAnswer(vendor: VendorId, command: string): Promise<string> {
  const key = `${vendor}\n${command}`
  return (await (cache.get(key) ?? probeAndKeep(vendor, command, key))).output
}

/** The same for an account beside the usual one, asked again each time: it is signed in to in a terminal, which tells nobody. */
export async function accountSignInAnswer(vendor: VendorId, command: string, account: string): Promise<string> {
  return (await probeAndKeep(vendor, command, `${vendor}\n${command}\n${account}`, account)).output
}

/** What Claude Code calls the plan, by command and account. Only the name is kept: the rest of the answer names the account. */
const planNames = new Map<string, Promise<string | undefined>>()
const planKey = (command: string, account?: string) => (account ? `${command}\n${account}` : command)

/**
 * The plan's name in Claude Code's own words (`claude auth status --text`), so a plan that is renamed
 * shows its new name as soon as the CLI says it; undefined when the answer has no such line.
 */
export function claudePlanText(command: string, account?: string): Promise<string | undefined> {
  const key = planKey(command, account)
  let result = planNames.get(key)
  if (!result) {
    result = runAgentCommand(`${command} auth status --text`, false, undefined, accountEnv('claude', account)).then(({ output, timedOut }) => {
      // One that did not finish is asked again next time.
      if (timedOut) planNames.delete(key)
      return timedOut ? undefined : parseClaudePlanText(output)
    })
    planNames.set(key, result)
  }
  return result
}

async function runProbe(vendor: VendorId, command: string, background = false, account?: string): Promise<Probe> {
  const installed = await agentInstalled(vendor, command)
  if (installed !== true) return { installed, signIn: 'unknown', output: '' }
  const args = signInCheckArgs(vendor) ?? ['--version']
  const { output, code, timedOut } = await runAgentCommand([command, ...args].join(' '), background, undefined, accountEnv(vendor, account))
  if (timedOut) return { installed: null, signIn: 'unknown', detail: 'The check timed out.', timedOut: true, output: '' }
  // A helper can be missing even when the CLI itself was found.
  if (looksNotFound(output, code)) return { installed: null, signIn: 'unknown', output: '' }
  return { installed: true, signIn: parseSignIn(vendor, output), output }
}

/** Programs found so far, by the list asked for, until the user asks to look again. */
const found = new Map<string, Promise<string[]>>()

/**
 * Which of these programs can be started here (each command's first word), looked for all at
 * once in the shell the sessions use: one shell, not one for each. A name that is not a plain
 * program name is not looked for.
 */
export function findCommands(commands: readonly unknown[], force = false): Promise<string[]> {
  const names = [...new Set(commands.flatMap((c) => (typeof c === 'string' ? [c.trim().split(/\s+/)[0] ?? ''] : [])))].filter((n) => /^[\w.-]{1,64}$/.test(n)).sort()
  if (!names.length) return Promise.resolve([])
  const key = names.join('\n')
  if (force) found.delete(key)
  let result = found.get(key)
  if (!result) {
    result = runInShell(lookupLine(names)).then(async ({ output }) => {
      const here = readLookup(output, names)
      const behind = await Promise.all(here.map(({ name, shim }) => !shim || programBehind(name)))
      return here.filter((_, i) => behind[i]).map(({ name }) => name)
    })
    found.set(key, result)
  }
  return result
}

/**
 * Whether an editor's launcher has its program behind it: only an answer that it is not found says
 * no. A test run asks nothing (see isTestRun).
 */
async function programBehind(name: string): Promise<boolean> {
  if (isTestRun()) return true
  const { output, code } = await runAgentCommand(`${name} --version`)
  return !looksNotFound(output, code)
}

/** Runs an agent's own command, its output and errors together, with no window ever showing (see hiddenRun.ts). */
function runAgentCommand(commandLine: string, background = false, maxOutput = 64_000, env: Record<string, string> = {}): Promise<{ output: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    let output = ''
    const run = runHidden(commandLine, { stderr: true, env: { ...process.env, ...env, NO_COLOR: '1' }, background })
    const deadline = withDeadline(CHECK_TIMEOUT_MS, () => run.kill())
    const text = new StringDecoder('utf8')
    run.onData((chunk) => {
      if (output.length < maxOutput) output += text.write(chunk)
    })
    run.onExit((code) => {
      deadline.cancel()
      resolve({ output, code, timedOut: deadline.timedOut() })
    })
  })
}

/** PowerShell, cmd.exe and POSIX shells word this differently. */
function looksNotFound(output: string, code: number | null): boolean {
  return code === 127 || /is not recognized as (the )?name of a cmdlet|is not recognized as an internal or external command|command not found|CommandNotFoundException|cannot find the path specified/i.test(output)
}

function runInShell(commandLine: string): Promise<{ output: string; code: number | null; timedOut: boolean }> {
  const [file, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoLogo', '-NonInteractive', '-Command', commandLine]]
      : [process.env.SHELL || '/bin/sh', ['-l', '-c', commandLine]]
  return new Promise((resolve) => {
    let output = ''
    // stdin is closed, so a CLI that would ask a question gets EOF instead of waiting.
    const child = spawnHidden(file, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1' } })
    // With what the shell started (on Windows, PowerShell's own programs outlive it otherwise).
    const deadline = withDeadline(CHECK_TIMEOUT_MS, () => killTree(child, { signal: 'SIGTERM' }))
    const take = (text: StringDecoder) => (chunk: Buffer) => {
      if (output.length < 64_000) output += text.write(chunk)
    }
    child.stdout?.on('data', take(new StringDecoder('utf8')))
    child.stderr?.on('data', take(new StringDecoder('utf8')))
    child.on('error', () => {
      deadline.cancel()
      resolve({ output, code: 127, timedOut: deadline.timedOut() })
    })
    child.on('close', (code) => {
      deadline.cancel()
      resolve({ output, code, timedOut: deadline.timedOut() })
    })
  })
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function readJson(file: string): unknown {
  const text = readText(file)
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Codex's models as the CLI the person set up lists them (`debug models`, about a second), kept
 * for CODEX_LIST_OLD_MS. Its models_cache.json is shared by every Codex on the computer (the
 * desktop app's own CLI too), and an older one writes its shorter list back over a newer one's.
 * Asked only when a menu or page asks for the models, never on a timer; a list asked for again
 * is asked behind the screen, and one that could not be had leaves the file's list to be used.
 */
const CODEX_LIST_OLD_MS = 15 * 60_000
/** How long a check that needs the list waits for it before it answers with the file's list. */
const CODEX_LIST_WAIT_MS = 300
const codexLists = keptAnswers<ModelChoice[]>()

/** An account's plan decides its models, so each has a list of its own. */
const codexListKey = (command: string, account?: string): string => (account ? `${command}\n${account}` : command)

async function askCodexModels(command: string, account?: string): Promise<ModelChoice[]> {
  const { output, code, timedOut } = await runAgentCommand(`${command} debug models`, true, 4_000_000, accountEnv('codex', account))
  return timedOut || code !== 0 ? [] : parseCodexModelsCache(output)
}

async function codexCommandModels(command: string, account?: string): Promise<ModelChoice[]> {
  // A test run checks only stand-ins, never the agent's own CLI (see isTestRun).
  if (!command || (isTestRun() && command === vendorById('codex').command) || !canStart(command)) return []
  const key = codexListKey(command, account)
  if (!codexLists.get(key)) codexLists.set(key, askCodexModels(command, account).catch(() => []))
  else codexLists.renew(key, CODEX_LIST_OLD_MS, () => askCodexModels(command, account), (fresh) => fresh.length > 0)
  return (await codexLists.get(key)) ?? []
}

/** The models to offer and what the agent starts with by default. */
function readVendorFiles(vendor: VendorId, output: string, cwd: string | undefined, codexModels: ModelChoice[] = [], account?: string): { models: ModelChoice[]; defaults: AgentDefaults } {
  if (vendor === 'codex') {
    const home = account ?? codexHome()
    return { models: codexModels.length ? codexModels : parseCodexModelsCache(readText(join(home, 'models_cache.json'))), defaults: codexDefaults(readText(join(home, 'config.toml'))) }
  }
  if (vendor === 'grok') {
    const home = grokHome()
    return { models: parseGrokModelsCache(readText(join(home, 'models_cache.json'))), defaults: grokDefaults(output) }
  }
  if (vendor === 'claude') return readClaude(output, cwd, account)
  // Antigravity's models are the ones `agy models` listed (the sign-in check runs it).
  if (vendor === 'antigravity') return { models: parseAgyModels(output), defaults: {} }
  return { models: builtInModels(vendor), defaults: {} }
}

/** Claude Code's model catalog for the signed-in organization, its settings files and the session's environment. */
function readClaude(authOutput: string, cwd: string | undefined, account?: string): { models: ModelChoice[]; defaults: AgentDefaults } {
  const auth = parseClaudeAuth(authOutput)
  const catalogFile = claudeCatalogFile(join(account ?? claudeHome(), 'cache', 'model-catalog'), auth.orgId)
  // Without a catalog (Claude Code has not run yet), the aliases are offered as they are.
  const catalog = catalogFile ? parseClaudeModelCatalog(readText(catalogFile), auth.apiProvider) : null
  const models = catalog?.models.length ? catalog.models : builtInModels('claude')
  const defaults = claudeDefaults({
    env: sessionEnv(process.env),
    settings: claudeSettingsFiles(cwd, account).map(readJson),
    accountModel: catalog?.accountModel,
    models,
  })
  return { models, defaults }
}

/**
 * The catalog Claude Code keeps for its own model picker (`<org>-<hash>-cc.json`;
 * `-ccd` ones belong to the desktop app). The signed-in organization's, else the newest.
 */
function claudeCatalogFile(dir: string, orgId: string | undefined): string | null {
  let names: string[]
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('-cc.json'))
  } catch {
    return null
  }
  const mine = orgId ? names.filter((n) => n.startsWith(`${orgId}-`)) : []
  const pick = (mine.length ? mine : names)
    .map((n) => {
      try {
        return { file: join(dir, n), time: statSync(join(dir, n)).mtimeMs }
      } catch {
        return null
      }
    })
    .filter((x): x is { file: string; time: number } => x !== null)
    .sort((a, b) => b.time - a.time)[0]
  return pick?.file ?? null
}

/** Claude Code's settings files, from the one that wins to the one that loses: managed, local, project, user. */
/**
 * The permission mode the agent starts in when none is passed to it, in a folder, as its settings
 * set it (see DefaultPermission). Read when asked, without waiting on the disk: the settings may
 * have changed since the agent was last checked. `account`: the folder of the session's account.
 */
export async function defaultPermission(vendor: VendorId, cwd: string, account?: string): Promise<DefaultPermission> {
  const readJsonLater = async (file: string): Promise<unknown> => {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch {
      return undefined
    }
  }
  if (vendor === 'claude') {
    const files = claudeSettingsFiles(cwd, account)
    const settings = await Promise.all(files.map(readJsonLater))
    const outside = new Set(claudeSettingsFiles(undefined, account))
    return {
      runs: claudeDefaultPermission(settings),
      own: claudeDefaultPermission(settings.filter((_, i) => outside.has(files[i]!))),
    }
  }
  if (vendor === 'codex') {
    // Only its own config.toml is read, not a folder's: the same for both.
    const home = account ?? codexHome()
    const permission = codexDefaults(await readFile(join(home, 'config.toml'), 'utf8').catch(() => '')).permission
    return { runs: permission, own: permission }
  }
  return {}
}

export function claudeSettingsFiles(cwd: string | undefined, account?: string): string[] {
  const managed =
    process.platform === 'win32'
      ? ['C:\\Program Files\\ClaudeCode\\managed-settings.json', 'C:\\ProgramData\\ClaudeCode\\managed-settings.json']
      : process.platform === 'darwin'
        ? ['/Library/Application Support/ClaudeCode/managed-settings.json']
        : ['/etc/claude-code/managed-settings.json']
  const project = cwd ? [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json')] : []
  return [...managed, ...project, join(account ?? claudeHome(), 'settings.json')]
}
