// What differs per agent run over the Agent Client Protocol (acp.ts): how its CLI is started as an
// ACP agent. Kept small, so the common part stays the same for every agent.
//
// Each is run as the user installed it, signed in as they signed it in: the app starts the CLI's
// own ACP command in the session's folder and never touches its sign-in or its files.

import type { VendorId } from './index.ts'
import type { LaunchOptions } from './launch.ts'

/** How each vendor's CLI is started as an ACP agent, with the options chosen for the session. */
const ACP_COMMANDS: Partial<Record<VendorId, (options?: LaunchOptions) => string[]>> = {
  // Antigravity CLI 1.5.20: `agy acp` ("Start the Agent Client Protocol (ACP) stdio server").
  antigravity: () => ['acp'],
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
  return ACP_COMMANDS[vendor]?.(options) ?? null
}

/** Whether a session runs over ACP: an agent that offers it, started as a chat with no terminal. */
export function usesAcp(session: { vendor: VendorId; chatOnly?: true }): boolean {
  return session.chatOnly === true && acpAgentArgs(session.vendor) !== null
}

// What an agent is told once its session is open, for the options its flags cannot carry.
//
// Checked against Antigravity CLI 1.5.20 (`agy acp`): `session/new` answers with `modes` (default,
// accept-edits, auto, plan) and `configOptions` (model, thought_level); `session/set_mode` and
// `session/set_config_option` take them. Grok Build 1.0.98 (`grok agent stdio`) answers with
// `configOptions` for the model and its reasoning effort (both given by flags here already) and no
// modes at all: nothing but `--always-approve` changes what it asks.

/** One `session/set_config_option` to send. */
export interface AcpConfigChange {
  configId: string
  value: string
}

/** What to send after a session opens: its permission mode, then its config options. */
export interface AcpSessionSettings {
  mode?: string
  config: AcpConfigChange[]
}

const ACP_SETTINGS: Partial<Record<VendorId, { modes: Record<string, string>; model?: string; effort?: string }>> = {
  antigravity: { modes: { acceptEdits: 'accept-edits', auto: 'auto', plan: 'plan' }, model: 'model', effort: 'thought_level' },
}

/** Its mode and config options to set once its session is open (nothing for what its flags carry). */
export function acpSessionSettings(vendor: VendorId, options?: LaunchOptions): AcpSessionSettings {
  const spec = ACP_SETTINGS[vendor]
  const settings: AcpSessionSettings = { config: [] }
  if (!spec || !options) return settings
  const mode = options.permission ? spec.modes[options.permission] : undefined
  if (mode) settings.mode = mode
  if (spec.model && options.model) settings.config.push({ configId: spec.model, value: options.model })
  if (spec.effort && options.effort) settings.config.push({ configId: spec.effort, value: options.effort })
  return settings
}

/** The permission modes a chat of an ACP agent can really carry; one not listed here carries any. */
const ACP_PERMISSIONS: Partial<Record<VendorId, readonly string[]>> = {
  grok: ['default', 'bypassPermissions'],
  antigravity: ['acceptEdits', 'auto', 'plan'],
}

/** Whether a chat of an ACP agent can carry this permission mode (one it cannot is not offered). */
export function acpCarriesPermission(vendor: VendorId, permission: string): boolean {
  const carried = ACP_PERMISSIONS[vendor]
  return !carried || carried.includes(permission)
}
