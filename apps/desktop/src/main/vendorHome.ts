// Where each agent's CLI keeps its own files (its conversations, sessions, settings, sign-in): the
// folder its variable names, else the one in the user's home. Read each time, as a test or the
// user may set the variable after the app started.
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Claude Code's folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`). */
export const claudeHome = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/** Codex's folder (`CODEX_HOME`, else `~/.codex`). */
export const codexHome = (): string => process.env.CODEX_HOME || join(homedir(), '.codex')

/** Grok's folder (`GROK_HOME`, else `~/.grok`). */
export const grokHome = (): string => process.env.GROK_HOME || join(homedir(), '.grok')
