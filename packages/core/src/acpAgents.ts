// What differs per agent run over the Agent Client Protocol (acp.ts): how its CLI is started as an
// ACP agent. Kept small, so the common part stays the same for every agent.
//
// Each is run as the user installed it, signed in as they signed it in: the app starts the CLI's
// own ACP command in the session's folder and never touches its sign-in or its files.

import type { VendorId } from './index.ts'

/** The arguments that start each vendor's CLI as an ACP agent. */
const ACP_COMMANDS: Partial<Record<VendorId, readonly string[]>> = {
  // Antigravity CLI 1.5.20: `agy acp` ("Start the Agent Client Protocol (ACP) stdio server").
  antigravity: ['acp'],
}

/** The arguments after the CLI's own command that start it as an ACP agent; null when it is not run so. */
export function acpAgentArgs(vendor: VendorId): readonly string[] | null {
  return ACP_COMMANDS[vendor] ?? null
}

/** Whether a session runs over ACP: an agent that offers it, started as a chat with no terminal. */
export function usesAcp(session: { vendor: VendorId; chatOnly?: true }): boolean {
  return session.chatOnly === true && acpAgentArgs(session.vendor) !== null
}
