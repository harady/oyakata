// What each agent can do, in one place. The same questions (can its conversation be shown as a chat,
// continued after a restart, compacted from another session, read, listed in History, shown in the
// usage bar, put a question to, where does it keep its files) used to be answered by several lists
// of their own, so adding an agent, or a system, meant finding every one. Each answer here is what
// the app already answered; the lists and checks elsewhere read this table.
//
// Answers that differ in more than yes or no stay where they are (how an agent is continued in
// resume.ts, how a chat is forked, how its sign-in is read).

import type { VendorId } from './vendors.ts'

export interface VendorAbilities {
  /** Its conversation can be shown as a chat (and a session of it can run as a chat with no terminal). */
  chat: boolean
  /** A restart goes on with the same conversation (how it is started again is in resume.ts). */
  resume: boolean
  /** Its conversation can be compacted from another session. */
  compact: boolean
  /** Its conversation is kept in files the app reads, so another session can read it. */
  read: boolean
  /** The History tab lists its past conversations. */
  history: boolean
  /** Its subscription usage is shown. */
  usage: boolean
  /** `oyakata ask` can put a one-off question to it. */
  ask: boolean
  /**
   * Where it keeps its own files: the environment variable that moves them, and the folder under
   * the person's home when that is not set (each part is one name, joined with the system's separator).
   */
  home: { env?: string; dir: readonly string[] }
}

/** The agents the app knows well, in the order they are listed. A row here also holds the agent's conversation IDs to UUIDs (see isSessionConversationId). */
const ABILITIES = {
  claude: { chat: true, resume: true, compact: true, read: true, history: true, usage: true, ask: false, home: { env: 'CLAUDE_CONFIG_DIR', dir: ['.claude'] } },
  codex: { chat: true, resume: true, compact: true, read: true, history: true, usage: true, ask: true, home: { env: 'CODEX_HOME', dir: ['.codex'] } },
  grok: { chat: false, resume: true, compact: false, read: true, history: true, usage: true, ask: true, home: { env: 'GROK_HOME', dir: ['.grok'] } },
  antigravity: {
    chat: false,
    resume: false,
    compact: false,
    read: true,
    history: true,
    usage: true,
    ask: true,
    home: { env: 'OYAKATA_ANTIGRAVITY_HOME', dir: ['.gemini', 'antigravity-cli'] },
  },
} as const satisfies Partial<Record<VendorId, VendorAbilities>>

type Known = keyof typeof ABILITIES
type FlagName = { [K in keyof VendorAbilities]: VendorAbilities[K] extends boolean ? K : never }[keyof VendorAbilities]

/** The agents that can do `flag`, as a type. */
export type VendorsWith<K extends FlagName> = { [V in Known]: (typeof ABILITIES)[V][K] extends true ? V : never }[Known]

/** What `vendor` can do. An agent the app only starts in a terminal, or a shell, has no entry. */
export function vendorAbilities(vendor: VendorId): VendorAbilities | undefined {
  return (ABILITIES as Partial<Record<VendorId, VendorAbilities>>)[vendor]
}

/** Whether `vendor` can do `flag`. */
export function vendorSupports(vendor: VendorId, flag: FlagName): boolean {
  return vendorAbilities(vendor)?.[flag] === true
}

/** The agents that can do `flag`, in the listed order. */
export function vendorsWith<K extends FlagName>(flag: K): readonly VendorsWith<K>[] {
  return (Object.keys(ABILITIES) as Known[]).filter((vendor) => ABILITIES[vendor][flag] === true) as unknown as readonly VendorsWith<K>[]
}
