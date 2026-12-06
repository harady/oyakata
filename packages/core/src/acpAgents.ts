// What differs per agent run over the Agent Client Protocol (acp.ts): how its CLI is started as an
// ACP agent. Kept small, so the common part stays the same for every agent.
//
// Each is run as the user installed it, signed in as they signed it in: the app starts the CLI's
// own ACP command in the session's folder and never touches its sign-in or its files.

import type { VendorId } from './index.ts'
import type { LaunchOptions } from './launch.ts'

/** How each vendor's CLI is started as an ACP agent, with the options chosen for the session. */
const ACP_COMMANDS: Partial<Record<VendorId, (options?: LaunchOptions) => string[]>> = {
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
  return ACP_COMMANDS[vendor]?.(options) ?? null
}

/**
 * The ACP session mode (`session/set_mode`) for a permission chosen for this launch.
 * Antigravity CLI 1.5.25 starts a chat in `default` (it asks) and also offers `plan`,
 * `accept-edits` and `auto`. Bypass permissions is the start flag, not one of those modes.
 * An agent that sets its mode on the command line, or has none here, gives null.
 */
export function acpSessionMode(vendor: VendorId, permission?: string): string | null {
  if (vendor !== 'antigravity' || !permission || permission === 'bypassPermissions') return null
  if (permission === 'acceptEdits') return 'accept-edits'
  if (permission === 'auto' || permission === 'plan') return permission
  return null
}

/** Whether a session runs over ACP: an agent that offers it, started as a chat with no terminal. */
export function usesAcp(session: { vendor: VendorId; chatOnly?: true }): boolean {
  return session.chatOnly === true && acpAgentArgs(session.vendor) !== null
}
