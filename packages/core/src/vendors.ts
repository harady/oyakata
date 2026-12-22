// The agents the app knows, kept on their own so the command and its guide can list them
// without waiting on the rest of the model (that file loads this one).
import type { Language } from './settings.ts'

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
  | 'pi'
  | 'vibe'
  | 'codebuddy'
  | 'devin'
  | 'junie'
  | 'qoder'
  | 'minimax'
  | 'mimo'
  | 'shell'
  | CustomAgentId

/** The id of an agent the person added in the settings. */
export type CustomAgentId = `custom-${string}`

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
   * A CLI offered once its program is found on this computer.
   */
  extra?: true
  /** Mark chat support as experimental in the New session agent picker. */
  experimentalChat?: true
  /** The vendor's own page on installing its CLI and signing in, for someone who has not yet. */
  setupUrl?: string
  /** That page in another of the app's languages, only where the vendor publishes one; read it with `setupUrlIn`. */
  setupUrlTranslated?: Partial<Record<Exclude<Language, 'en'>, string>>
  /** The vendor's own web page showing the account's use; none for a vendor that has no such page. */
  usageUrl?: string
  /** What a person types in a terminal to sign in (the app never runs it). */
  signIn?: string
  /** For an agent added in the settings: the command line that starts it as an ACP agent, for a chat. */
  acp?: string
  /**
   * The vendor's own command that installs its CLI, for PowerShell on Windows and a shell
   * elsewhere (one its page does not give is left out). The app types it in a terminal and never presses Enter.
   */
  install?: { windows?: string; others?: string }
}

export const VENDORS: readonly Vendor[] = [
  // Shown as Claude in either way it runs (a terminal, or chat only through the Agent SDK's
  // stream mode, whose branding guidelines keep the name Claude Code for Anthropic's own product).
  { id: 'claude', label: 'Claude', program: 'Claude Code', command: 'claude', setupUrl: 'https://code.claude.com/docs/en/setup', setupUrlTranslated: { ja: 'https://code.claude.com/docs/ja/setup' }, usageUrl: 'https://claude.ai/code#settings/usage', signIn: 'claude',
    // https://code.claude.com/docs/en/setup
    install: { windows: 'irm https://claude.ai/install.ps1 | iex', others: 'curl -fsSL https://claude.ai/install.sh | bash' } },
  { id: 'codex', label: 'Codex', command: 'codex', setupUrl: 'https://learn.chatgpt.com/docs/codex/cli', setupUrlTranslated: { ja: 'https://learn.chatgpt.com/ja-JP/docs/codex/cli' }, usageUrl: 'https://chatgpt.com/settings/usage?tab=overview', signIn: 'codex login',
    // https://learn.chatgpt.com/docs/codex/cli
    install: { windows: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', others: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' } },
  { id: 'grok', label: 'Grok Build', command: 'grok', setupUrl: 'https://docs.grok.com/build/overview', usageUrl: 'https://grok.com/?_s=usage', signIn: 'grok',
    // https://docs.grok.com/build/overview
    install: { windows: 'irm https://x.ai/cli/unified/install.ps1 | iex', others: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash' } },
  { id: 'antigravity', label: 'Antigravity', command: 'agy', setupUrl: 'https://antigravity.google/docs/getting-started?tab=cli', signIn: 'agy',
    // https://antigravity.google/docs/getting-started?tab=cli
    install: { windows: 'irm https://antigravity.google/cli/install.ps1 | iex', others: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' } },
  { id: 'copilot', label: 'GitHub Copilot', command: 'copilot', extra: true, experimentalChat: true, signIn: 'copilot login',
    setupUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli',
    install: { windows: 'winget install GitHub.Copilot', others: 'curl -fsSL https://gh.io/copilot-install | bash' } },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', extra: true, signIn: 'opencode auth login', setupUrl: 'https://opencode.ai/docs/cli/acp/' },
  // Its free sign-in moved to Antigravity (listed before the other CLIs); it keeps working with an API key.
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', extra: true, setupUrl: 'https://github.com/google-gemini/gemini-cli',
    install: { windows: 'npm install -g @google/gemini-cli', others: 'npm install -g @google/gemini-cli' } },
  // Its maker's command-line agent has become Grok Build, so no setup page or install command is
  // offered: this entry is for a `cursor-agent` already here.
  { id: 'cursor', label: 'Cursor CLI', command: 'cursor-agent', extra: true },
  { id: 'goose', label: 'Goose', command: 'goose', extra: true, experimentalChat: true, signIn: 'goose configure', setupUrl: 'https://github.com/aaif-goose/goose',
    install: { others: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash' } },
  { id: 'kilo', label: 'Kilo Code', command: 'kilo', extra: true, experimentalChat: true, signIn: 'kilo auth login', setupUrl: 'https://github.com/Kilo-Org/kilocode',
    install: { windows: 'npm install -g @kilocode/cli', others: 'curl -fsSL https://kilo.ai/cli/install | bash' } },
  { id: 'qwen', label: 'Qwen Code', command: 'qwen', extra: true, experimentalChat: true, signIn: 'qwen', setupUrl: 'https://github.com/QwenLM/qwen-code',
    install: { windows: 'irm https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1 | iex', others: 'curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash' } },
  // Kimi Code CLI replaces the earlier kimi-cli; both start with `kimi`.
  { id: 'kimi', label: 'Kimi Code', command: 'kimi', extra: true, experimentalChat: true, signIn: 'kimi login', setupUrl: 'https://moonshotai.github.io/kimi-code/en/guides/getting-started.html',
    install: { windows: 'irm https://code.kimi.com/kimi-code/install.ps1 | iex', others: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash' } },
  { id: 'amp', label: 'Amp', command: 'amp', extra: true },
  { id: 'aider', label: 'Aider', command: 'aider', extra: true, setupUrl: 'https://aider.chat/docs/install.html',
    install: { windows: 'powershell -ExecutionPolicy ByPass -c "irm https://aider.chat/install.ps1 | iex"', others: 'curl -LsSf https://aider.chat/install.sh | sh' } },
  { id: 'crush', label: 'Crush', command: 'crush', extra: true, setupUrl: 'https://github.com/charmbracelet/crush',
    install: { windows: 'winget install charmbracelet.crush', others: 'npm install -g @charmland/crush' } },
  { id: 'cline', label: 'Cline', command: 'cline', extra: true, experimentalChat: true, signIn: 'cline auth', setupUrl: 'https://github.com/cline/cline',
    install: { windows: 'npm install -g cline', others: 'npm install -g cline' } },
  { id: 'droid', label: 'Droid', command: 'droid', extra: true, experimentalChat: true, signIn: 'droid', setupUrl: 'https://github.com/Factory-AI/factory',
    install: { windows: 'irm https://app.factory.ai/cli/windows | iex', others: 'curl -fsSL https://app.factory.ai/cli | sh' } },
  { id: 'kiro', label: 'Kiro', command: 'kiro-cli chat --tui', extra: true, experimentalChat: true, signIn: 'kiro-cli login', setupUrl: 'https://kiro.dev/docs/getting-started/installation/',
    install: { others: 'curl -fsSL https://cli.kiro.dev/install | bash' } },
  { id: 'auggie', label: 'Auggie', command: 'auggie', extra: true, experimentalChat: true, signIn: 'auggie auth login', setupUrl: 'https://docs.augmentcode.com/cli/setup-auggie/install-auggie-cli' },
  { id: 'muse', label: 'Muse Code', command: 'muse', extra: true, experimentalChat: true, signIn: 'muse', setupUrl: 'https://dev.meta.ai/docs/muse-code',
    install: { windows: 'irm https://dev.meta.ai/install.ps1 | iex', others: 'curl -fsSL https://dev.meta.ai/install.sh | bash' } },
  // https://pi.dev/docs/latest/quickstart
  { id: 'pi', label: 'Pi', command: 'pi', extra: true },
  // https://docs.mistral.ai/vibe/code/cli/install-setup
  { id: 'vibe', label: 'Mistral Vibe', command: 'vibe', extra: true, setupUrl: 'https://github.com/mistralai/mistral-vibe',
    install: { others: 'curl -LsSf https://mistral.ai/vibe/install.sh | bash' } },
  // https://www.tencentcloud.com/document/product/1256/77266
  { id: 'codebuddy', label: 'CodeBuddy Code', command: 'codebuddy', extra: true, setupUrl: 'https://cnb.cool/codebuddy/codebuddy-code',
    install: { windows: 'npm install -g @tencent-ai/codebuddy-code', others: 'npm install -g @tencent-ai/codebuddy-code' } },
  // https://docs.devin.ai/cli
  { id: 'devin', label: 'Devin CLI', command: 'devin', extra: true },
  // https://github.com/JetBrains/junie
  { id: 'junie', label: 'Junie CLI', command: 'junie', extra: true, setupUrl: 'https://github.com/jetbrains/junie',
    install: { windows: "powershell -NoProfile -ExecutionPolicy Bypass -Command \"iex (irm 'https://junie.jetbrains.com/install.ps1')\"", others: 'curl -fsSL https://junie.jetbrains.com/install.sh | bash' } },
  // https://docs.qoder.com/cli/installation
  { id: 'qoder', label: 'Qoder CLI', command: 'qoder', extra: true },
  // https://platform.minimax.io/docs/m-plan/minimax-code
  { id: 'minimax', label: 'MiniMax Code', command: 'mcode', extra: true, setupUrl: 'https://github.com/MiniMax-AI/minimax-code',
    install: { windows: 'irm https://filecdn.minimax.chat/public/install.ps1 | iex', others: 'curl -fsSL https://filecdn.minimax.chat/public/install.sh | bash' } },
  // https://github.com/XiaomiMiMo/MiMo-Code
  { id: 'mimo', label: 'MiMo Code', command: 'mimo', extra: true, setupUrl: 'https://github.com/XiaomiMiMo/MiMo-Code',
    install: { windows: 'powershell -ep Bypass -c "irm https://mimo.xiaomi.com/install.ps1 | iex"', others: 'curl -fsSL https://mimo.xiaomi.com/install | bash' } },
  { id: 'shell', label: 'Shell', command: '' },
]

/**
 * A program the person added in the settings. It starts in a terminal, like the other extras, and
 * also as a chat when it has an ACP command (experimental): the app knows nothing of it but what it
 * says over the protocol.
 */
export interface CustomAgent {
  id: CustomAgentId
  label: string
  /** The command line it starts with, in the session's folder. */
  command: string
  /** The command line that starts it as an ACP agent (`mytool acp`), for a chat; none: a terminal only. */
  acp?: string
}

const CUSTOM_AGENT_ID = /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/
const CUSTOM_AGENTS_MAX = 12

/** The agents added in the settings, kept for the lookups below (set again when the settings change). */
let customVendors: readonly Vendor[] = []

/** The stored list, keeping the entries that can be used: a unique id, a name and a one-line command. */
export function validCustomAgents(raw: unknown): CustomAgent[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const result: CustomAgent[] = []
  for (const item of raw) {
    if (result.length >= CUSTOM_AGENTS_MAX) break
    if (!item || typeof item !== 'object') continue
    const { id, label, command, acp } = item as Record<string, unknown>
    if (typeof id !== 'string' || typeof label !== 'string' || typeof command !== 'string') continue
    const name = label.trim()
    const line = command.trim()
    if (!CUSTOM_AGENT_ID.test(id) || id.length > 40 || result.some((a) => a.id === id)) continue
    if (!name || name.length > 40 || !line || line.length > 512 || /[\u0000-\u001f]/.test(name + line)) continue
    // A chat command that cannot be used is dropped, and the agent kept for its terminal.
    const chat = typeof acp === 'string' ? acp.trim() : ''
    const usable = chat.length > 0 && chat.length <= 512 && !/[\u0000-\u001f]/.test(chat)
    result.push({ id: id as CustomAgentId, label: name, command: line, ...(usable ? { acp: chat } : {}) })
  }
  return result.length ? result : undefined
}

/** An id for a new agent from its name, one that no listed agent has. */
export function newCustomAgentId(label: string, taken: readonly string[]): CustomAgentId {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'agent'
  let id = `custom-${base}` as CustomAgentId
  for (let n = 2; taken.includes(id) || VENDORS.some((v) => v.id === id); n++) id = `custom-${base}-${n}` as CustomAgentId
  return id
}

export function setCustomAgents(list: readonly CustomAgent[] | undefined): void {
  customVendors = (list ?? []).map((a): Vendor => ({ id: a.id, label: a.label, command: a.command, extra: true, ...(a.acp ? { acp: a.acp } : {}) }))
}

/** The agents the app knows and the ones added in the settings, in the order the lists show them. */
export function allVendors(): readonly Vendor[] {
  if (!customVendors.length) return VENDORS
  const shell = VENDORS[VENDORS.length - 1]!
  return [...VENDORS.slice(0, -1), ...customVendors, shell]
}

export function isCustomAgentId(id: string): id is CustomAgentId {
  return CUSTOM_AGENT_ID.test(id)
}

export function vendorById(id: VendorId): Vendor {
  return VENDORS.find((v) => v.id === id) ?? customVendors.find((v) => v.id === id) ?? VENDORS[VENDORS.length - 1]!
}

/** The vendor's setup page in the app's language, or its English one where it has no other. */
export function setupUrlIn(vendor: Vendor, language: Language): string | undefined {
  return (language === 'en' ? undefined : vendor.setupUrlTranslated?.[language]) ?? vendor.setupUrl
}

/** The vendor's program by its own name (see `Vendor.program`). */
export function vendorProgram(id: VendorId): string {
  const vendor = vendorById(id)
  return vendor.program ?? vendor.label
}
