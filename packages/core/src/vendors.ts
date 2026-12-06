// The agents the app knows, kept on their own so the command and its guide can list them
// without waiting on the rest of the model (that file loads this one).

/** The agents Oyakata knows well (status, options, resume), then other well-known CLIs, and a shell. */
export type VendorId =
  | 'claude'
  | 'codex'
  | 'grok'
  | 'antigravity'
  | 'copilot'
  | 'opencode'
  | 'gemini'
  | 'cursor'
  | 'goose'
  | 'kilo'
  | 'qwen'
  | 'kimi'
  | 'amp'
  | 'aider'
  | 'crush'
  | 'cline'
  | 'droid'
  | 'kiro'
  | 'auggie'
  | 'muse'
  | 'shell'

export interface Vendor {
  id: VendorId
  /** The agent's name, as lists, tabs and the chat show it. */
  label: string
  /**
   * The program's own name, where the CLI itself is meant: installing it, signing in, its own
   * settings. Unset when it is the same as the label.
   */
  program?: string
  /** Command started in the session's folder. Empty means a plain shell. */
  command: string
  /**
   * A CLI the app only starts in a terminal: its status is told from the terminal, it is not
   * continued after a restart, and it has no chat view or options. Offered once it is found.
   */
  extra?: true
  /** The vendor's own page on installing its CLI and signing in, for someone who has not yet. */
  setupUrl?: string
  /** What a person types in a terminal to sign in (the app never runs it). */
  signIn?: string
}

export const VENDORS: readonly Vendor[] = [
  // Shown as Claude in either way it runs (a terminal, or chat only through the Agent SDK's
  // stream mode, whose branding guidelines keep the name Claude Code for Anthropic's own product).
  { id: 'claude', label: 'Claude', program: 'Claude Code', command: 'claude', setupUrl: 'https://code.claude.com/docs/en/setup', signIn: 'claude' },
  { id: 'codex', label: 'Codex', command: 'codex', setupUrl: 'https://developers.openai.com/codex/cli/', signIn: 'codex login' },
  { id: 'grok', label: 'Grok Build', command: 'grok', setupUrl: 'https://docs.x.ai/build/overview', signIn: 'grok' },
  { id: 'antigravity', label: 'Antigravity', command: 'agy', setupUrl: 'https://antigravity.google/docs/cli/install', signIn: 'agy' },
  { id: 'copilot', label: 'GitHub Copilot', command: 'copilot', extra: true },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', extra: true },
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', extra: true },
  { id: 'cursor', label: 'Cursor', command: 'cursor-agent', extra: true },
  { id: 'goose', label: 'Goose', command: 'goose', extra: true },
  { id: 'kilo', label: 'Kilo Code', command: 'kilo', extra: true },
  { id: 'qwen', label: 'Qwen Code', command: 'qwen', extra: true },
  { id: 'kimi', label: 'Kimi', command: 'kimi', extra: true },
  { id: 'amp', label: 'Amp', command: 'amp', extra: true },
  { id: 'aider', label: 'Aider', command: 'aider', extra: true },
  { id: 'crush', label: 'Crush', command: 'crush', extra: true },
  { id: 'cline', label: 'Cline', command: 'cline', extra: true },
  { id: 'droid', label: 'Droid', command: 'droid', extra: true },
  { id: 'kiro', label: 'Kiro', command: 'kiro-cli chat --tui', extra: true },
  { id: 'auggie', label: 'Auggie', command: 'auggie', extra: true },
  { id: 'muse', label: 'Muse Code', command: 'muse', extra: true },
  { id: 'shell', label: 'Shell', command: '' },
]

export function vendorById(id: VendorId): Vendor {
  return VENDORS.find((v) => v.id === id) ?? VENDORS[VENDORS.length - 1]!
}

/** The vendor's program by its own name (see `Vendor.program`). */
export function vendorProgram(id: VendorId): string {
  const vendor = vendorById(id)
  return vendor.program ?? vendor.label
}
