// Where each agent's CLI keeps its own files (its conversations, sessions, settings, sign-in): the
// folder its variable names, else the one in the user's home. Read each time, as a test or the
// user may set the variable after the app started.
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { sameAccountFolder, type AccountVendor } from '@oyakata/core'

/** Claude Code's folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`). */
export const claudeHome = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/** Codex's folder (`CODEX_HOME`, else `~/.codex`). */
export const codexHome = (): string => process.env.CODEX_HOME || join(homedir(), '.codex')

/** Antigravity's folder (`OYAKATA_ANTIGRAVITY_HOME` in the checks, else `~/.gemini/antigravity-cli`). */
export const antigravityHome = (): string => process.env.OYAKATA_ANTIGRAVITY_HOME || join(homedir(), '.gemini', 'antigravity-cli')

/** Grok's folder (`GROK_HOME`, else `~/.grok`). */
export const grokHome = (): string => process.env.GROK_HOME || join(homedir(), '.grok')

/**
 * The folders of the accounts added in the app (see core's accounts.ts), and the account each
 * session's conversation is of, by the conversation's ID.
 */
export interface AccountHomes extends Record<AccountVendor, string[]> {
  conversations: Record<string, string>
}
let accounts: AccountHomes = { claude: [], codex: [], conversations: {} }
const listeners: (() => void)[] = []

export const accountHomes = (): AccountHomes => accounts

/** The accounts' folders, from the state (or, in a worker, from the main process). */
export function setAccountHomes(next: AccountHomes): void {
  if (JSON.stringify(next) === JSON.stringify(accounts)) return
  accounts = next
  for (const listener of listeners) listener()
}

/** Makes an account's folder when it is not there: Codex does not start without it. Nothing is put in it. */
export function makeAccountFolder(folder: string): void {
  try {
    mkdirSync(folder, { recursive: true })
  } catch {
    // Its CLI says what is wrong with the folder when it starts.
  }
}

export function onAccountHomes(listener: () => void): void {
  listeners.push(listener)
}

const withAccounts = (usual: string, more: readonly string[]): string[] => [usual, ...more.filter((f) => !sameAccountFolder(f, usual))]

/** Every folder Claude Code's conversations may be in: the usual one first, then the accounts'. */
export const claudeHomes = (): string[] => withAccounts(claudeHome(), accounts.claude)

/** The same for Codex. */
export const codexHomes = (): string[] => withAccounts(codexHome(), accounts.codex)

/**
 * The same folders, for one conversation: its own session's account first. One account's folder can
 * be a copy of another's, so a conversation's file can be in both, and only its account's goes on.
 */
export function homesOfConversation(vendor: AccountVendor, conversationId: string): string[] {
  const homes = vendor === 'codex' ? codexHomes() : claudeHomes()
  const own = accounts.conversations[conversationId]
  return own ? [own, ...homes.filter((f) => !sameAccountFolder(f, own))] : homes
}
