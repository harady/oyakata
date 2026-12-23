import type { AcpStart } from '../acpAgents.ts'
import type { LaunchOptions } from '../launch.ts'
import type { Vendor } from '../vendors.ts'

/**
 * How an agent runs as a chat over the Agent Client Protocol (see acpAgents.ts). Each is run as the
 * user installed it, signed in as they signed it in: the app starts the CLI's own ACP command in the
 * session's folder and never touches its sign-in or its files.
 */
export interface AcpChat {
  /** The arguments after the CLI's own command that start it as an ACP agent, with the options chosen for the session. */
  args: (options?: LaunchOptions) => string[]
  /** What it needs besides those arguments. */
  start?: AcpStart
  /** What the chat says when the agent asks for a sign-in first (ACP's `auth_required`): the agent's own command that signs in. */
  signInWords?: string
  /** The command that signs in, in a terminal, from the command the agent is set to run; none for an agent that asks when it is started. */
  signIn?: (command: string) => string
  /** What the chat says when the agent could not start for want of set-up done outside the app, from the agent's own error. */
  setupWords?: (error: string) => string | undefined
  /** Its chat is asked about a folder new to the user before it starts there (see acpAsksFolder). */
  asksFolder?: true
  /** The permission modes its chat can really carry. */
  permissions: readonly string[]
  /** The session mode for a permission chosen, for an agent with a plain answer (see acpSessionMode). */
  sessionMode?: (permission?: string) => string
}

/** An agent run over ACP: its file here holds all that is its own. To add one, list it in vendors.ts. */
export interface AcpVendor extends Vendor {
  chat: AcpChat
}
