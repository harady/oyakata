// Claude Code's subscription usage, asked of the CLI itself: `claude -p "/usage"`. It prints the
// weekly (and, when the plan has one, the 5 hour) usage and when each resets, and does not call the
// model. Oyakata never reads Claude Code's sign-in or talks to Anthropic: the CLI does it as it
// would in a terminal. When it is asked is in usageSources.ts.

import { statSync } from 'node:fs'
import { accountEnv, parseClaudeUsageText, sessionEnv, type VendorUsage } from '@oyakata/core'
import { pipeCommand } from './pipeCommand'
import { probe } from './probeProgram'

/** It takes about 15 seconds: it also adds up the sessions on the computer. */
const USAGE_TIMEOUT_MS = 60_000
/** The first Claude Code whose `/usage` prints this without calling the model (older ones may send it as a message). */
const FIRST_VERSION = [2, 1, 345] as const

let checked: string | undefined

/**
 * Reads the usage once; null when there is nothing to keep (not found, an older version, not on a
 * subscription, signed out, a changed wording, a timeout), so the status line's numbers stay.
 * `folder` is where it runs: not a project, so no project hook or setting is read. `account` is the
 * folder of the account asked about; without it, the usual one.
 */
export async function askClaude(command: string, folder: string, inFront: () => boolean, account?: string): Promise<VendorUsage | null> {
  const env = { ...sessionEnv(process.env), ...accountEnv('claude', account), NO_COLOR: '1', DISABLE_AUTOUPDATER: '1' }
  try {
    const program = pipeCommand(command, env)
    const stat = statSync(program.file)
    const fingerprint = JSON.stringify([command, program.file, stat.size, stat.mtimeMs])
    if (checked !== fingerprint) {
      const result = await probe(program, ['--version'], env, 15_000, { cwd: folder, closeInput: true })
      const match = /(\d+)\.(\d+)\.(\d+)/.exec(result.text)
      const found = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
      const supported = result.code === 0 && !!found && versionAtLeast(found, FIRST_VERSION)
      // Only a supported one is remembered; an older one is looked at again at the next attempt, so an update is seen.
      checked = supported ? fingerprint : undefined
      if (!supported) return null
    }
    if (!inFront()) return null
    // Only the project and local settings are read, not the user's own (~/.claude/settings.json): its hooks
    // (a session start, say) would tell other tools about a session every time the bar reads, and
    // there is none to tell. The sign-in is not a setting, so it is still the user's.
    const result = await probe(program, ['-p', '/usage', '--no-session-persistence', '--setting-sources', 'project,local'], env, USAGE_TIMEOUT_MS, { cwd: folder, closeInput: true })
    return result.code === 0 ? parseClaudeUsageText(result.text, Date.now()) : null
  } catch {
    return null
  }
}

function versionAtLeast(version: number[], least: readonly number[]): boolean {
  for (let i = 0; i < least.length; i++) {
    if (version[i]! !== least[i]!) return version[i]! > least[i]!
  }
  return true
}
