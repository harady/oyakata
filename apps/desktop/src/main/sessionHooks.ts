// What the sessions the app starts are given: the settings files of their hooks, their status line
// and the guide to the `oyakata` command, each for that session alone, and their environment.
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { claudeSettingsArg, commandWords, withUserClaudeSettings, ACCOUNT_ENV_NAMES, type AgentHookEvent, botClaudePermissions, claudeSecretServer, CLAUDE_HTML_TOOL, CLAUDE_SECRET_TOOL, codexGuideConfig, claudeHookSettings, type ClaudePeer, claudeStatusLineRelay, CLI_PORT_FILE, CLI_PORT_FILE_VAR, CLI_RUNTIME_VAR, CLI_SCRIPT_NAME, CLI_SESSION_VAR, CLI_TOKENS_DIR, CLI_URL_VAR, cliTokensFileName, CODEX_GUIDE_POINTER, codexHookArgs, codexHookRelay, codexPermissionRelay, codexSetsDeveloperInstructions, type AgentInfo, claudeStatusLineUncounted, compactedContextUsage, withKnownLimit, type ContextUsage, isOwnGrokHookFile, parseClaudePeer, parseClaudeStatusLineInfo, parseEnvLines, peerNameFor, pickClaudeStatusLine, quoteShellArg, sessionEnv, allVendors, withCliEnv, withCliTokenHash, withCodexProcessOfItsOwn } from '@oyakata/core'
import { cliTokenHash, hookEndpoints, type HookServer } from '../host/hookServer'
import type { AgentEvent, SpawnRequest, StatusSource } from '../shared/api'
import type { FarRelays } from '@oyakata/core'
import { runsElsewhere, sessionAccountFolder, savedSettings, sessionById, stateNamingSessions } from './appState'
import { botOfSession } from './bots'
import { readInTime, writeFileInPlaceSync } from './fileInPlace'
import { readClaudeCompacted, readCodexInfo } from './chatWatch'
import { sideloadRefused } from './claudeSideload.ts'
import { claudeSessions, codexSessions, hiddenWindow, lastAgentInfo, ptys, send } from './mainContext'
import { removeFolderSync } from './removeFolder'
import { hostHookKeys } from './sessionHost'
import { hasPosixShellForClaude } from './shellLaunch'
import { recordClaudeStatusLine } from './usage'
import { claudeHome, claudeHomes, codexHome, grokHome } from './vendorHome.ts'

/**
 * What the app sets as it gets ready (see whenReady):
 * - `oldSettingsCleared`: settles once the settings files left behind are cleared, the session host found or started;
 * - `ownHookServer`: the app's own endpoint for the agents' hooks, run only when there is no session host to run it;
 * - `cliBinDir`: the folder with the `oyakata` command, put first on each session's PATH;
 * - `guidePluginDir`: the app's Claude Code plugin with the guide to the `oyakata` command (see agentGuide.ts),
 *   null until written, or if it cannot be;
 * - `grokHook`: where what Grok Build's record says goes, where its hooks' events went.
 */
export const hookSetup: {
  oldSettingsCleared: Promise<void>
  ownHookServer: HookServer | null
  cliBinDir: string | null
  guidePluginDir: string | null
  grokHook: ((event: AgentEvent) => void) | null
} = { oldSettingsCleared: Promise.resolve(), ownHookServer: null, cliBinDir: null, guidePluginDir: null, grokHook: null }

/** The session host's, made from the keys it gave (kept while they are the same). */
let hostHooks: { keys: object; endpoints: HookServer } | null = null

/** The sessions' hook addresses: the session host's endpoint (it keeps them while the app is away), or the app's own. */
export function hooks(): HookServer | null {
  const keys = hostHookKeys()
  if (!keys) return hookSetup.ownHookServer
  if (hostHooks?.keys !== keys) hostHooks = { keys, endpoints: hookEndpoints(keys) }
  return hostHooks.endpoints
}

/** Per-session settings files for agent hooks. Recreated on every launch. */
export function hooksDir(): string {
  return join(app.getPath('userData'), 'session-hooks')
}

/** Each session's hook files live in a folder of their own. */
export function sessionHooksDir(sessionId: string): string {
  return join(hooksDir(), sessionId.replace(/[^\w-]/g, '_'))
}

/**
 * Removes a file or folder of the app's own, if it can. A folder an agent still has a file
 * open in cannot always be removed at once on Windows (EBUSY, ENOTEMPTY): it is tried a few
 * more times, then left for the next start, which clears it again. It never throws, so
 * starting or quitting the app does not fail over a leftover file.
 */
export function removeQuietly(path: string): void {
  try {
    removeFolderSync(path, 3)
  } catch (err) {
    console.warn(`Oyakata could not remove ${path}:`, err)
  }
}

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** How full each Claude Code session last said its context window was: when to compact it (see sessionMail.ts). */
export const lastContext = new Map<string, ContextUsage>()

/** How full a session's context window is now, as its agent last said; undefined when it has not said. */
export function contextOf(sessionId: string): ContextUsage | undefined {
  const said = lastContext.get(sessionId)
  if (said) return said
  const session = sessionById(sessionId)
  return session?.vendor === 'codex' && session.vendorSessionId && !runsElsewhere(sessionId) ? readCodexInfo(session.vendorSessionId)?.context : undefined
}

/**
 * A Claude Code status line payload: the plan's usage, and what the session says about
 * itself (model, effort, fast mode, context), sent to the renderer when it changed.
 */
export function onStatusLine(payload: unknown, sessionId: string, machine?: string): void {
  // Known by the host it came through, or by the session's place: one of a far host not in the
  // state (taken up before this start, or removed here and left running there) has no place here.
  const elsewhere = !!machine || runsElsewhere(sessionId)
  if (!elsewhere) recordClaudeStatusLine(payload, sessionId, sessionAccountFolder(sessionId))
  if (!sessionId || !ptys.has(sessionId)) return
  const info = parseClaudeStatusLineInfo(payload)
  if (!info) return
  const said = ++statusLinesSaid
  lastStatusLine.set(sessionId, said)
  const uncounted = claudeStatusLineUncounted(payload)
  // A session on another machine is shown from what it sends.
  if (!uncounted || elsewhere) return tellAgentInfo(sessionId, info)
  // After a compaction it counts nothing until the next reply: its record says what is left.
  void readClaudeCompacted(uncounted.conversationId)
    .catch(() => null)
    .then((left) => {
      // A later status line has said more meanwhile, or the session is gone.
      if (lastStatusLine.get(sessionId) !== said || !ptys.has(sessionId)) return
      const context = left === null ? undefined : compactedContextUsage(left, uncounted.size)
      tellAgentInfo(sessionId, context ? { ...info, context } : info)
    })
}

/**
 * Status lines numbered as they come, from every session: each session's latest, to tell a reading
 * that is out of date. Counted across sessions, so that one forgotten when its session ended and
 * started again under the same ID never matches a reading from before.
 */
let statusLinesSaid = 0
export const lastStatusLine = new Map<string, number>()

function tellAgentInfo(sessionId: string, said: AgentInfo): void {
  const info = said.context ? { ...said, context: withKnownLimit(said.context, lastContext.get(sessionId)) } : said
  if (info.context) lastContext.set(sessionId, info.context)
  const key = JSON.stringify(info)
  if (lastAgentInfo.get(sessionId) === key) return
  lastAgentInfo.set(sessionId, key)
  send('agent:info', sessionId, info)
}

export const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The name other Claude Code sessions send messages to for this conversation, from Claude Code's session files. */
export function claudeMessageName(vendorSessionId: string): string | null {
  const peers: ClaudePeer[] = []
  for (const dir of claudeHomes().map((home) => join(home, 'sessions'))) {
    let files: string[]
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json'))
    } catch {
      continue
    }
    for (const f of files) {
      const text = readText(join(dir, f))
      // Cheap check first: most files are other conversations.
      const peer = text?.includes(vendorSessionId) ? parseClaudePeer(text) : null
      if (peer) peers.push(peer)
    }
  }
  return peerNameFor(peers, vendorSessionId)
}

/**
 * Adds the usage relay as the session's status line (see
 * `claudeStatusLineRelay`). It runs the user's own status line, read from the
 * same settings files Claude Code reads, so the terminal shows what it did.
 */
function addUsageStatusLine(settings: Record<string, unknown>, dir: string, cwd: string, sessionId: string, home = claudeHome(), commandSettings: string | null = null): void {
  const hookServer = hooks()
  if (!hookServer || !hasPosixShellForClaude()) return
  const user = pickClaudeStatusLine([
    readText(join(home, 'settings.json')),
    readText(join(cwd, '.claude', 'settings.json')),
    readText(join(cwd, '.claude', 'settings.local.json')),
    commandSettings,
  ])
  const files = { script: join(dir, 'statusline.sh'), userScript: join(dir, 'user-statusline.sh'), config: join(dir, 'statusline.curl') }
  const relay = claudeStatusLineRelay(hookServer.usageEndpoint(sessionId), user, files)
  if (!relay) return
  if (relay.config) writeFileSync(files.config, relay.config, { encoding: 'utf8', mode: 0o600 })
  writeFileSync(files.script, relay.script, 'utf8')
  if (relay.userScript) writeFileSync(files.userScript, relay.userScript, 'utf8')
  settings.statusLine = relay.statusLine
}


/**
 * The pointer to the `oyakata` command's guide for a Codex session, or null when it is not given:
 * the session has no `oyakata` command, or Codex's own settings (the user's, or the folder's) set
 * developer instructions, which the app's would take the place of.
 */
export function codexGuidePointer(cwd: string, home = codexHome()): string | null {
  if (!hookSetup.cliBinDir) return null
  const files = [join(home, 'config.toml')]
  for (let dir = cwd, up = dirname(cwd); ; dir = up, up = dirname(up)) {
    files.push(join(dir, '.codex', 'config.toml'))
    if (up === dir) break
  }
  return files.some((f) => codexSetsDeveloperInstructions(readText(f) ?? '')) ? null : CODEX_GUIDE_POINTER
}

/**
 * A terminal agent's command, with the guide to the `oyakata` command for this session alone:
 * Claude Code loads the app's plugin with `--plugin-dir`; Codex gets the pointer with `-c`.
 * Nothing is written to their settings.
 */
export function withAgentGuide(command: string, req: SpawnRequest): string {
  if (!command || !hookSetup.cliBinDir) return command
  if (req.vendor === 'claude' && hookSetup.guidePluginDir && !sideloadRefused()) return `${command} --plugin-dir ${quoteShellArg(hookSetup.guidePluginDir, process.platform)}`
  if (req.vendor === 'codex' && codexGuidePointer(req.cwd, userEnv(req.env).CODEX_HOME)) return `${command} -c ${quoteShellArg(codexGuideConfig(), process.platform)}`
  return command
}

/** Vendors whose status is estimated from terminal activity when there are no hooks. */
// Every agent but a plain shell: the ones known well get hooks, the others are told from the terminal.
export const AGENT_VENDORS = { has: (id: string) => allVendors().some((v) => v.id === id && v.id !== 'shell') }

/**
 * Writes a session's settings file, readable by the user alone: it may hold what the user's own
 * `--settings` gave (an `env` with a key, say).
 */
function writeSettingsFile(file: string, settings: Record<string, unknown>): void {
  writeFileSync(file, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 })
  // A file left by an earlier start keeps its mode: set again.
  if (process.platform !== 'win32') chmodSync(file, 0o600)
}

/**
 * What a `--settings` in the user's Claude Code command gives: its text and value, or null. Claude
 * Code takes only the last `--settings`, the app's, so the app's file holds these too.
 */
function commandClaudeSettings(req: SpawnRequest): { text: string; value: unknown } | null {
  if (req.vendor !== 'claude') return null
  const arg = claudeSettingsArg(commandWords(req.command))
  if (arg === undefined) return null
  // A path from the home folder, as the shell would give it in a terminal (~/x.json, $HOME/x.json).
  const home = /^(~|\$HOME|\$\{HOME\}|%USERPROFILE%)(?=[\\/])/
  const path = home.test(arg) ? homedir() + arg.replace(home, '') : resolve(req.cwd, arg)
  const text = arg.trim().startsWith('{') ? arg : readText(path)
  if (!text) return null
  try {
    return { text, value: JSON.parse(text) }
  } catch {
    return null
  }
}

const OWN_TOOLS_FILE = 'claude-mcp.json'
/** Whether a Claude Code session was started with the app's own tools. */
export const givenOwnTools = (sessionId: string): boolean => existsSync(join(sessionHooksDir(sessionId), OWN_TOOLS_FILE))

/**
 * Adds status hooks to a vendor command and says where the status will come
 * from. Nothing is written to Claude Code's or Codex's config files:
 * - Claude Code: a settings file for this session, passed with `--settings`.
 * - Codex: `-c` overrides that point at a relay script for this session.
 * - Grok Build: none; its status is read from its record of the conversation (see grokWatch.ts).
 * Other vendors, and these two when their hooks cannot be set up, fall back
 * to activity-based status.
 */
export function withStatusHooks(req: SpawnRequest): { command: string; statusSource: StatusSource; settingsFile?: string; mcpConfigFile?: string } {
  if (!req.command || !AGENT_VENDORS.has(req.vendor)) return { command: req.command, statusSource: 'none' }
  const fallback = { command: req.vendor === 'codex' ? withCodexProcessOfItsOwn(req.command, process.platform) : req.command, statusSource: 'activity' as const }
  const hookServer = hooks()
  // A bot's conversation: the folders it works in, and its own `oyakata` commands allowed.
  const bot = req.vendor === 'claude' ? botOfSession(req.sessionId) : null
  const botPermissions = bot ? botClaudePermissions(bot) : null
  if (!hookServer || process.env.OYAKATA_STATUS_SOURCE === 'activity') {
    // Without hooks, Claude Code still gets a settings file when fast mode is chosen, or for a bot.
    if (req.vendor === 'claude' && (req.fastMode !== undefined || botPermissions)) {
      const file = join(sessionHooksDir(req.sessionId), 'claude-settings.json')
      mkdirSync(dirname(file), { recursive: true })
      const own = { ...(req.fastMode !== undefined ? { fastMode: req.fastMode } : {}), ...(botPermissions ? { permissions: botPermissions } : {}) }
      writeSettingsFile(file, withUserClaudeSettings(commandClaudeSettings(req)?.value, own))
      return { command: `${req.command} --settings ${quoteShellArg(file, process.platform)}`, statusSource: 'activity', settingsFile: file }
    }
    return fallback
  }
  const dir = sessionHooksDir(req.sessionId)
  const endpoint = hookServer.endpointFor(req.sessionId)
  const statusHooks = Boolean(req.stream) || savedSettings().agentStatusHooks !== false
  const statusSource = statusHooks ? 'hooks' : 'activity'
  if (req.vendor === 'claude') {
    const file = join(dir, 'claude-settings.json')
    mkdirSync(dir, { recursive: true })
    const settings: Record<string, unknown> = claudeHookSettings(endpoint, statusHooks)
    const own = commandClaudeSettings(req)
    addUsageStatusLine(settings, dir, existsSync(req.cwd) ? req.cwd : homedir(), req.sessionId, userEnv(req.env).CLAUDE_CONFIG_DIR, own?.text ?? null)
    // Settings passed with --settings hold for this session only; the user's own file is not touched.
    if (req.fastMode !== undefined) settings.fastMode = req.fastMode
    // The tools that ask the person for a secret and that show a figure: allowed, as all they do is show a card or a frame.
    // Only for a session shown as a chat: the card is drawn in the chat's input area, so one in a terminal would wait for nothing.
    const secretServer = hookSetup.cliBinDir && req.stream && !sideloadRefused() ? claudeSecretServer(process.execPath, join(hookSetup.cliBinDir, CLI_SCRIPT_NAME)) : null
    const allow = [...(secretServer ? [CLAUDE_SECRET_TOOL, CLAUDE_HTML_TOOL] : []), ...(botPermissions?.allow ?? [])]
    if (allow.length || botPermissions?.additionalDirectories.length) {
      settings.permissions = { allow, ...(botPermissions?.additionalDirectories.length ? { additionalDirectories: botPermissions.additionalDirectories } : {}) }
    }
    writeSettingsFile(file, withUserClaudeSettings(own?.value, settings))
    claudeSessions.add(req.sessionId)
    let command = `${req.command} --settings ${quoteShellArg(file, process.platform)}`
    let mcpConfigFile: string | undefined
    if (secretServer) {
      // Added to the user's own servers, never in place of them (no --strict-mcp-config).
      // The last --mcp-config holds for a name given twice (2.1.358), so this follows the command's own words.
      const mcpFile = join(dir, OWN_TOOLS_FILE)
      writeFileSync(mcpFile, JSON.stringify(secretServer, null, 2), 'utf8')
      mcpConfigFile = mcpFile
      command += ` --mcp-config ${quoteShellArg(mcpFile, process.platform)}`
    }
    return { command, statusSource, settingsFile: file, ...(mcpConfigFile ? { mcpConfigFile } : {}) }
  }
  if (req.vendor === 'codex') {
    const relay = codexHookRelay(endpoint, process.platform)
    const permission = codexPermissionRelay(endpoint, process.platform)
    const file = relay ? join(dir, relay.fileName) : null
    const permissionFile = permission ? join(dir, permission.fileName) : null
    const args = file && permissionFile ? codexHookArgs(file, process.platform, sha256Hex, permissionFile, statusHooks) : null
    if (!relay || !permission || !file || !permissionFile || !args) return fallback
    mkdirSync(dir, { recursive: true })
    // The address curl reads, readable by this user only.
    if (relay.config) writeFileSync(join(dir, relay.config.fileName), relay.config.content, { encoding: 'utf8', mode: 0o600 })
    writeFileSync(file, relay.content, 'utf8')
    writeFileSync(permissionFile, permission.content, 'utf8')
    if (process.platform !== 'win32') {
      chmodSync(file, 0o755)
      chmodSync(permissionFile, 0o755)
    }
    codexSessions.add(req.sessionId)
    const quoted = args.map((a) => (a === '-c' ? a : quoteShellArg(a, process.platform)))
    return { command: [req.command, ...quoted].join(' '), statusSource }
  }
  // Grok Build: the activity estimate until its record says more (see grokWatch.ts).
  return fallback
}

/**
 * A Codex command on another machine with its hooks, through the relays put in `folder` there
 * (see codexFarRelays), as withStatusHooks gives them here; null when they cannot be given.
 */
export function withFarCodexHooks(command: string, folder: string, relays: FarRelays, platform: 'win32' | 'linux'): { command: string; statusSource: StatusSource } | null {
  const dir = platform === 'win32' ? folder.replace(/\//g, '\\') : folder
  const sep = platform === 'win32' ? '\\' : '/'
  const statusHooks = savedSettings().agentStatusHooks !== false
  const args = codexHookArgs(`${dir}${sep}${relays.status}`, platform, sha256Hex, `${dir}${sep}${relays.permission}`, statusHooks)
  if (!args) return null
  return { command: [command, ...args.map((a) => (a === '-c' ? a : quoteShellArg(a, platform)))].join(' '), statusSource: statusHooks ? 'hooks' : 'activity' }
}

/**
 * Takes away the Grok Build status hook files earlier versions placed in Grok's own settings
 * (`<GROK_HOME>/hooks`), and only those (see isOwnGrokHookFile): nothing of the app's goes there
 * any more. Only by an installed app, so a development build or a test leaves an installed one's
 * as they are until it is updated.
 */

/**
 * What Grok Build's record of a session's conversation said: told as its hooks' events were (the
 * windows hear it), and to the terminal's status, as a hook naming no session is (one naming its
 * session is taken to have reached the session host first).
 */
export function grokRecordSaid(sessionId: string, hook: AgentHookEvent): void {
  hookSetup.grokHook?.({ ...hook, sessionId })
  ptys.get(sessionId)?.statusHook({ ...hook, sessionId: '' })
}

export function removeOldGrokHooks(): void {
  if (!app.isPackaged || hiddenWindow) return
  const dir = join(grokHome(), 'hooks')
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) if (isOwnGrokHookFile(name)) removeQuietly(join(dir, name))
}

export function removeHookSettings(sessionId: string): void {
  removeQuietly(sessionHooksDir(sessionId))
}

/** The variables the user set for an agent, checked again here: the page could send anything. */
export function userEnv(env: unknown): Record<string, string> {
  if (!env || typeof env !== 'object') return {}
  const lines = Object.entries(env as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'string' && !/[\r\n]/.test(v) ? [`${k}=${v}`] : []))
  return parseEnvLines(lines.join('\n'))
}

/**
 * The environment a session starts with: the app's own, plus the `oyakata` command when it is ready.
 * `own`: the session's own variables. An account's folder among them is not the app's (see ACCOUNT_ENV_NAMES).
 */
export function sessionEnvWithCli(sessionId: string, own: Record<string, string> = {}): Record<string, string> {
  const env = sessionEnv(process.env)
  for (const name of ACCOUNT_ENV_NAMES) if (own[name]) delete env[name]
  // Started from a session of another copy of the app: its command must not reach that copy.
  delete env[CLI_SESSION_VAR]
  delete env[CLI_URL_VAR]
  delete env[CLI_RUNTIME_VAR]
  delete env[CLI_PORT_FILE_VAR]
  const hookServer = hooks()
  if (!hookServer || !hookSetup.cliBinDir) return env
  const url = hookServer.cliEndpoint(sessionId)
  return withCliEnv(env, { sessionId, url, runtime: process.execPath, binDir: hookSetup.cliBinDir, delimiter, portFile: rememberCliAddress(sessionId, url) })
}

/** Where the hashes of the tokens the sessions' `oyakata` commands were given are kept (see CLI_TOKENS_DIR). */
export function cliTokensDir(): string {
  return join(app.getPath('userData'), CLI_TOKENS_DIR)
}

/**
 * Keeps what a program the session starts needs to reach the app after it starts again (see
 * CLI_PORT_FILE_VAR): the port its command's address is on now, and the hash of its token, so the
 * app started again takes that token still. Neither gives the token. Returns the port's file, or
 * undefined when they cannot be written; the command then only has the address it started with.
 */
function rememberCliAddress(sessionId: string, url: string): string | undefined {
  const { port, pathname } = new URL(url)
  const token = pathname.split('/')[2] ?? ''
  const portFile = join(app.getPath('userData'), CLI_PORT_FILE)
  const tokensFile = join(cliTokensDir(), cliTokensFileName(sessionId))
  try {
    mkdirSync(cliTokensDir(), { recursive: true })
    // In place whole: emptied by a full disk, the tokens taken before would be lost.
    writeFileInPlaceSync(tokensFile, withCliTokenHash(existsSync(tokensFile) ? readInTime(tokensFile) : null, cliTokenHash(token)), { backup: false, flush: false, retry: false, mode: 0o600 })
    writeFileSync(portFile, port, { encoding: 'utf8', mode: 0o600 })
    return portFile
  } catch (err) {
    console.warn('Oyakata could not keep the address of the oyakata command:', err)
    return undefined
  }
}

/**
 * Takes away the token hashes of sessions no longer in the app (see CLI_TOKENS_DIR). Only when the
 * state could be read: otherwise every session's would go, and none could be told apart.
 */
export function forgetEndedCliTokens(): void {
  const state = stateNamingSessions()
  if (!state) return
  const kept = new Set(state.sessions.map((s) => cliTokensFileName(s.id)))
  let names: string[]
  try {
    names = readdirSync(cliTokensDir())
  } catch {
    return
  }
  for (const name of names) if (!kept.has(name)) removeQuietly(join(cliTokensDir(), name))
}
