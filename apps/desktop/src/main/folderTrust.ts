// Whether the person trusted a folder an agent is to be run in. An agent run without its own
// screen (a chat, a draft, a side question) has no question of its own, so everything that runs one
// that way asks here first.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeTrustsFolder, codexKnowsFolder, folderTrustedHere, type AppSettings, type VendorId } from '@oyakata/core'
import { madeFrom, repositoryWithCheckout } from './worktrees'

/** What is said, in place of running an agent, in a folder not trusted yet. */
export const TRUST_FIRST = 'This folder is not trusted yet. Start a chat in it and trust it first.'

const recordAt = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Whether the person trusted `folder` for `vendor`: here, or in the agent's own record (only read),
 * which `env` may place elsewhere. A worktree is trusted as its repository is, when the repository
 * has it on its list.
 */
export async function folderTrusted(settings: AppSettings | undefined, vendor: VendorId, folder: string, env: NodeJS.ProcessEnv = {}): Promise<boolean> {
  // Checks start agents in folders they just made: they set this (testData.mjs).
  if (process.env.OYAKATA_TRUST_ALL_FOLDERS === '1') return true
  const trusts = (folders: string[]): boolean => {
    if (folders.some((f) => folderTrustedHere(settings, f))) return true
    if (vendor === 'claude') {
      const record = recordAt(join(env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'))
      return folders.some((f) => claudeTrustsFolder(record, f))
    }
    if (vendor === 'codex') return codexKnowsFolder(recordAt(join(env.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')), folders)
    return false
  }
  // The app's own record of the worktrees it made: the repository, though git no longer says it.
  const origin = madeFrom(folder)
  if (trusts(origin ? [folder, origin] : [folder])) return true
  const root = await repositoryWithCheckout(folder)
  return root !== null && trusts([root])
}
