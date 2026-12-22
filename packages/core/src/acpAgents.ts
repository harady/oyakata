// What differs per agent run over the Agent Client Protocol (acp.ts): how its CLI is started as an
// ACP agent. Kept small, so the common part stays the same for every agent.
//
// Each is run as the user installed it, signed in as they signed it in: the app starts the CLI's
// own ACP command in the session's folder and never touches its sign-in or its files.

import type { VendorId } from './index.ts'
import type { AcpSelectOption } from './acp.ts'
import type { AgentDefaults } from './agentDefaults.ts'
import { splitAgyModel, type LaunchOptions } from './launch.ts'
import { isCustomAgentId, vendorById } from './vendors.ts'

/** How each vendor's CLI is started as an ACP agent, with the options chosen for the session. */
const ACP_COMMANDS: Partial<Record<VendorId, (options?: LaunchOptions) => string[]>> = {
  copilot: () => ['--acp'],
  opencode: () => ['acp'],
  // Kimi Code CLI: `kimi acp` runs it as an ACP agent over stdio, as editors start it.
  kimi: () => ['acp'],
  // Cline: `cline --acp` runs it as an ACP agent over stdio, as editors start it.
  cline: () => ['--acp'],
  // Kilo Code: `kilo acp` runs it as an ACP agent over stdio (answers `initialize` and opens a session unsigned on a real runner).
  kilo: () => ['acp'],
  // Muse Code 1.5: `muse acp` runs it as an ACP agent over stdio; its makers still mark that experimental,
  // so it is turned on by a variable that is set for the chat only (see ACP_STARTS).
  muse: () => ['acp'],
  // Kiro CLI 3.13: `kiro-cli acp` runs it as an ACP agent over stdio (its terminal command is `kiro-cli chat --tui`, see ACP_STARTS).
  kiro: () => ['acp'],
  // Qwen Code: `qwen --acp` runs it as an ACP agent over stdio, as editors start it (`--experimental-acp` is its older name).
  qwen: () => ['--acp'],
  // Goose 1.64: `goose acp` runs it as an ACP agent over stdio. The model's provider is set up
  // beforehand with `goose configure`; a session started without one fails (see acpSetupWords).
  goose: () => ['acp'],
  // Augment's Auggie CLI: `auggie --acp` runs it as an ACP agent over stdio, as editors start it.
  auggie: () => ['--acp'],
  // Factory's Droid CLI: `droid exec --output-format acp` runs it as an ACP agent over stdio, as editors start it.
  droid: () => ['exec', '--output-format', 'acp'],
  // Antigravity CLI 1.5.25: `agy acp` ("Start the Agent Client Protocol (ACP) stdio server").
  // `--dangerously-skip-permissions` auto-approves every tool request. Plan, Accept edits and Auto
  // are not flags of this command: the session lists them and `session/set_mode` sets one.
  antigravity: (o) => ['acp', ...(o?.permission === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : [])],
  // Grok Build 1.0.92: `grok agent stdio` ("Run the agent over stdio"), the way its makers say to
  // build it into other tools, with its own updates off (`--no-auto-update`, which they ask of a
  // tool that starts it). `grok agent` takes the model, the effort, and `--always-approve` for a
  // session that asks nothing; any other permission mode is its own default (it asks).
  grok: (o) => [
    '--no-auto-update',
    'agent',
    ...(o?.model ? ['-m', o.model] : []),
    ...(o?.effort ? ['--reasoning-effort', o.effort] : []),
    ...(o?.permission === 'bypassPermissions' ? ['--always-approve'] : []),
    'stdio',
  ],
}

/** The arguments after the CLI's own command that start it as an ACP agent; null when it is not run so. */
export function acpAgentArgs(vendor: VendorId, options?: LaunchOptions): readonly string[] | null {
  return ACP_COMMANDS[vendor]?.(options) ?? (customAcp(vendor) ? [] : null)
}

/** The ACP command line of an agent added in the settings, when it has one (see CustomAgent). */
function customAcp(vendor: VendorId): string | undefined {
  return isCustomAgentId(vendor) ? vendorById(vendor).acp : undefined
}

/**
 * Whether the app shows a chat's model, mode and effort only as its agent names them once the
 * session opens (OpenCode, and any agent added in the settings), rather than from what it knows of it.
 */
export function acpAnnouncesOptions(vendor: VendorId): boolean {
  return vendor === 'opencode' || !!customAcp(vendor)
}

/**
 * What an agent's ACP server needs besides arguments after its command, for an agent whose ACP
 * server is not its terminal command with more words: a program of its own (`vibe-acp`), a command
 * whose terminal words ACP must not get (`kiro-cli chat --tui` for `kiro-cli acp`), or a variable
 * that turns it on.
 */
export interface AcpStart {
  /** Run in place of the agent's own command; a command the user set is theirs and kept. */
  program?: string
  /** Set for the ACP server only. */
  env?: Readonly<Record<string, string>>
}

const ACP_STARTS: Partial<Record<VendorId, AcpStart>> = {
  muse: { env: { MUSE_EXPERIMENTAL_ACP: 'on' } },
  kiro: { program: 'kiro-cli' },
  // Updates of its own off, as its ACP registry entry asks of an app that starts it.
  auggie: { env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' } },
  droid: { env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' } },
}

/** The command line an ACP chat runs: the program, its arguments, and what to add to its environment. */
export interface AcpCommandLine {
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
}

/**
 * How a session's agent is started as an ACP agent, from the command it is run with (the one set in
 * Settings, or empty for its own); null when it is not run so.
 */
export function acpCommandLine(vendor: VendorId, command: string, options?: LaunchOptions): AcpCommandLine | null {
  // An agent added in the settings starts its chat with its own ACP command line, whole.
  const own = customAcp(vendor)
  if (own) return { command: own, args: [], env: {} }
  const args = acpAgentArgs(vendor, options)
  return args ? acpCommandLineOf(ACP_STARTS[vendor], vendorById(vendor).command, command, args) : null
}

/** acpCommandLine for one agent's start: its own command is replaced by its ACP program, one set by the user is not. */
export function acpCommandLineOf(start: AcpStart | undefined, own: string, command: string, args: readonly string[]): AcpCommandLine {
  const set = command.trim()
  const isOwn = !set || set === own
  return { command: start?.program && isOwn ? start.program : set || own, args, env: { ...start?.env } }
}

/**
 * The ACP session mode (`session/set_mode`) for a permission chosen for this launch.
 * Antigravity CLI 1.5.25 starts a chat in `default` (it asks) and also offers `plan`,
 * `accept-edits` and `auto`. Bypass permissions is the start flag, not one of those modes.
 * Grok Build 1.0.112 starts in `agent` and takes `plan` (it lists no modes, and `ask` acts as `agent`
 * does); it asks as it started, and never asking is its start flag, as above.
 * An agent that sets its mode on the command line, or has none here, gives null.
 */
export function acpSessionMode(vendor: VendorId, permission?: string): string | null {
  if (vendor === 'grok') return permission === 'plan' ? 'plan' : null
  // Goose starts in `auto`, which approves every tool call: the chat asks (`approve`) unless
  // never asking was chosen.
  if (vendor === 'goose') return permission === 'bypassPermissions' ? 'auto' : 'approve'
  if (vendor !== 'antigravity' || !permission || permission === 'bypassPermissions') return null
  if (permission === 'acceptEdits') return 'accept-edits'
  if (permission === 'auto' || permission === 'plan') return permission
  return null
}

/** What a chat says when its agent asks for a sign-in first (ACP's `auth_required`): the agent's own command that signs in. */
const ACP_SIGN_IN: Partial<Record<VendorId, string>> = {
  copilot: 'GitHub Copilot is not signed in. Run copilot login in a terminal, then try again.',
  opencode: 'OpenCode is not signed in. Run opencode auth login in a terminal, then try again.',
  kimi: 'Kimi Code is not signed in. Run kimi login in a terminal, then try again.',
  cline: 'Cline is not signed in. Run cline auth in a terminal, then try again.',
  kilo: 'Kilo Code is not signed in. Run kilo auth login in a terminal, then try again.',
  muse: 'Muse Code is not signed in. Run muse in a terminal and sign in, then try again.',
  kiro: 'Kiro is not signed in. Run kiro-cli login in a terminal, then try again.',
  qwen: 'Qwen Code is not signed in. Run qwen in a terminal and use /auth, then try again.',
  auggie: 'Auggie is not signed in. Run auggie auth login in a terminal, then try again.',
  droid: 'Droid is not signed in. Run droid in a terminal and sign in, then try again.',
  antigravity: 'Antigravity is not signed in. Run agy in a terminal and sign in, then try again.',
  grok: 'Grok Build is not signed in. Run grok in a terminal and sign in, then try again.',
}

export function acpSignInWords(vendor: VendorId): string | undefined {
  return ACP_SIGN_IN[vendor]
}

/**
 * What a chat says when its agent could not start for want of set-up done outside the app, from the
 * agent's own error. Goose answers a session started with no model provider with an internal error
 * rather than a request to sign in.
 */
export function acpSetupWords(vendor: VendorId, error: string): string | undefined {
  // Only what Goose says when it has no provider (its data: "Failed to resolve provider and model: ... GOOSE_PROVIDER"):
  // an overloaded model or a rate limit mentions a provider or a model too, and is shown as it is.
  if (vendor === 'goose' && /GOOSE_PROVIDER|Failed to resolve provider and model/i.test(error)) return 'Goose has no model provider set up. Run goose configure in a terminal, then try again.'
  return undefined
}

/**
 * Whether an agent's chat can be copied into a new one (ACP `session/fork`): Antigravity says it
 * can in its hello; Grok Build does not.
 */
export function acpForksChat(vendor: VendorId): boolean {
  return vendor === 'antigravity'
}

/** Continue in terminal needs an independent copy from ACP when the terminal cannot make one. */
export function acpCopiesForTerminal(vendor: VendorId): boolean {
  return vendor === 'antigravity' || vendor === 'opencode'
}

/** Whether a session runs over ACP: an agent that offers it, started as a chat with no terminal. */
export function usesAcp(session: { vendor: VendorId; chatOnly?: true }): boolean {
  return session.chatOnly === true && acpAgentArgs(session.vendor) !== null
}


// The model and effort of an ACP chat, for an agent that takes them as config options once its
// session is open rather than as flags (acpSessionMode does the same for its permission mode).
//
// Checked against Antigravity CLI 1.5.20 (`agy acp`): `session/new` answers with `configOptions`
// (model, thought_level), which `session/set_config_option` sets. Grok Build 1.0.112
// (`grok agent stdio`) takes its model and effort as flags (above) and lists no modes, but takes
// `plan` and `agent` with `session/set_mode` (checked on the real CLI: plan changes nothing, even with
// `--always-approve`; `agent` asks again for a command). Nothing but `--always-approve` makes it
// stop asking.

/** One `session/set_config_option` to send. */
export interface AcpConfigChange {
  configId: string
  value: string
}

const ACP_CONFIG: Partial<Record<VendorId, { model: string; effort: string }>> = {
  antigravity: { model: 'model', effort: 'thought_level' },
}

/**
 * What an agent runs when no model or effort was chosen for it, from the options its new session
 * answered with: its own default, which its settings do not say and which changes on its side. A
 * value chosen here is not the agent's, so it is left out.
 */
export function acpOwnDefaults(vendor: VendorId, options: readonly AcpSelectOption[], chosen: readonly AcpConfigChange[] = []): AgentDefaults | undefined {
  const ids = ACP_CONFIG[vendor]
  if (!ids) return undefined
  const current = (id: string) => options.find((o) => o.id === id)?.current
  const set = (id: string) => chosen.some((c) => c.configId === id)
  const model = set(ids.model) ? undefined : current(ids.model)
  const split = model ? splitAgyModel(model) : undefined
  const effort = set(ids.effort) ? undefined : (current(ids.effort) ?? split?.effort)
  if (!split && !effort) return undefined
  return { ...(split ? { model: split.id } : {}), ...(effort ? { efforts: { '*': effort } } : {}) }
}

/** The config options to set once the session is open: the model, then the effort. */
export function acpSessionConfig(vendor: VendorId, options?: LaunchOptions): AcpConfigChange[] {
  const ids = ACP_CONFIG[vendor]
  const changes: AcpConfigChange[] = []
  if (!ids || !options) return changes
  if (options.model) changes.push({ configId: ids.model, value: options.model })
  if (options.effort) changes.push({ configId: ids.effort, value: options.effort })
  return changes
}

/** The mode a chat is in when it has no permission mode chosen: the one it starts in. */
const acpStartingMode = (vendor: VendorId): string => (vendor === 'grok' ? 'agent' : 'default')

/**
 * The mode to set when a conversation is read back in. Grok remembers Plan with the conversation, so
 * a chat started again outside Plan must be told so; otherwise it stays in Plan.
 */
export function acpLoadMode(vendor: VendorId, permission?: string): { mode: string; required: boolean } | null {
  const mode = acpSessionMode(vendor, permission)
  if (mode) return { mode, required: true }
  // Only to undo a remembered Plan: an agent that does not take it can still open the chat.
  return vendor === 'grok' ? { mode: acpStartingMode(vendor), required: false } : null
}

/** What a running ACP chat is told when its options change, instead of being started again. */
export interface AcpLiveChange {
  /** `session/set_config_option` for each, in order: the model, then the effort. */
  config: AcpConfigChange[]
  /** `session/set_mode`, when the permission mode changed. */
  mode?: string
}

/**
 * How a running ACP chat takes a change of its options as it runs; null when it can only be started
 * again with them. Antigravity takes its model and effort as config options and its permission
 * modes as session modes (both are what it is given as it opens, above), so any change among those
 * goes at once. Never asking is a flag it starts with, so going to it or from it starts it again,
 * as does clearing the model or the effort (its own default is not one it names). Grok Build takes its
 * model and effort as flags only, but its plan mode as a session mode, so a change of that alone goes at once.
 */
export function acpLiveChange(vendor: VendorId, before: LaunchOptions | undefined, after: LaunchOptions | undefined): AcpLiveChange | null {
  const ids = ACP_CONFIG[vendor]
  const a = before ?? {}
  const b = after ?? {}
  const change: AcpLiveChange = { config: [] }
  if (!ids && (vendor !== 'grok' || (a.model ?? '') !== (b.model ?? '') || (a.effort ?? '') !== (b.effort ?? ''))) return null
  if (ids && (a.model ?? '') !== (b.model ?? '')) {
    if (!b.model) return null
    change.config.push({ configId: ids.model, value: b.model })
  }
  if (ids && (a.effort ?? '') !== (b.effort ?? '')) {
    if (!b.effort) return null
    change.config.push({ configId: ids.effort, value: b.effort })
  }
  if ((a.permission ?? '') !== (b.permission ?? '')) {
    if (a.permission === 'bypassPermissions' || b.permission === 'bypassPermissions') return null
    // No mode chosen is the one it starts in, which asks.
    const mode = b.permission ? acpSessionMode(vendor, b.permission) ?? (vendor === 'grok' && b.permission === 'default' ? acpStartingMode(vendor) : null) : acpStartingMode(vendor)
    if (!mode) return null
    change.mode = mode
  }
  return change
}

/** The config option IDs a running ACP chat may be told (see acpLiveChange), to check what the page asks for. */
export function acpLiveConfigIds(vendor: VendorId): readonly string[] {
  const ids = ACP_CONFIG[vendor]
  if (acpAnnouncesOptions(vendor)) return ['model', 'mode', 'effort']
  return ids ? [ids.model, ids.effort] : []
}

/** The session modes a running ACP chat may be told (see acpLiveChange). */
export function acpLiveModes(vendor: VendorId): readonly string[] {
  return vendor === 'antigravity' ? ['default', 'accept-edits', 'auto', 'plan'] : vendor === 'grok' ? ['agent', 'plan'] : []
}

/** The permission modes a chat of an ACP agent can really carry; one not listed here carries any. */
const ACP_PERMISSIONS: Partial<Record<VendorId, readonly string[]>> = {
  copilot: [], // Keep the CLI’s own approval policy.
  opencode: [], // Its primary agents are advertised at runtime, independently of permissions.
  kimi: [], // It keeps its own approval policy; a request is answered in the chat.
  cline: [], // It keeps its own approval setting; a request is answered in the chat.
  kilo: [], // Its modes (code, ask, debug, orchestrator, plan) are advertised at runtime; a request is answered in the chat.
  muse: [], // It keeps its own approval policy; a request is answered in the chat.
  kiro: [], // It keeps its own agent and trust settings; a request is answered in the chat.
  qwen: [], // It keeps its own approval mode; a request is answered in the chat.
  goose: ['default', 'bypassPermissions'], // It asks (`approve`), or never asks (`auto`); both are session modes.
  auggie: [], // It keeps its own approval policy; a request is answered in the chat.
  droid: [], // It keeps its own approval policy; a request is answered in the chat.
  // Never asking is its flag, the others a session mode (acpSessionMode); it also asks by default.
  antigravity: ['acceptEdits', 'auto', 'plan', 'bypassPermissions'],
  // Grok Build: it asks, plans (a mode), or never asks (its flag).
  grok: ['default', 'plan', 'bypassPermissions'],
}

/** Whether a chat of an ACP agent can carry this permission mode (one it cannot is not offered). */
export function acpCarriesPermission(vendor: VendorId, permission: string): boolean {
  // An agent added in the settings keeps its own approval policy.
  const carried = customAcp(vendor) ? [] : ACP_PERMISSIONS[vendor]
  return !carried || carried.includes(permission)
}

/**
 * What a session about to start keeps of its launch options: a chat run over ACP drops a
 * permission mode it cannot carry, so it is not shown as running in one. A terminal keeps all.
 */
export function acpStartLaunch<L extends { permission?: string }>(session: { vendor: VendorId; chatOnly?: true }, launch: L): L {
  if (!usesAcp(session) || !launch.permission || acpCarriesPermission(session.vendor, launch.permission)) return launch
  const { permission: _permission, ...rest } = launch
  return rest as L
}
