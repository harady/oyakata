// Whether the person trusted a folder an agent is to be run in. An agent run without its own
// screen (a chat, a draft, a side question) has no question of its own, so everything that runs one
// that way asks here first.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import { asksTrustForTerminal, claudeTrustsFolder, codexKnowsFolder, folderTrustedHere, isHere, runsUnseenCommand, type AppSettings, type ScheduledTask, trustedAround, type VendorId } from '@oyakata/core'
import { realPlace } from './drivePath'
import { mayStartInMadeFolder, startedInMadeFolder } from './madeFolders'
import { git, madeFrom, repositoryRoot, repositoryWithCheckout, sameFolder } from './worktrees'

/** What is said, in place of running an agent, in a folder not trusted yet. */
export const TRUST_FIRST = 'This folder is not trusted yet. Start a chat in it and trust it first.'

export const recordAt = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

/** Whether a folder trusted here still leads where it did when the person answered (see trustedPlaces). */
async function leadsThere(settings: AppSettings | undefined, trusted: string): Promise<boolean> {
  const place = settings?.trustedPlaces?.[trusted]
  if (!place) return true
  const [now, then] = await Promise.all([trusted, place].map((path) => realPlace(path).catch(() => null)))
  return !!now && !!then && sameFolder(now, then)
}

/** Whether the person trusted this folder, or a folder it is in, here: a link led elsewhere since does not count. */
export async function trustedHere(settings: AppSettings | undefined, folder: string): Promise<boolean> {
  for (const trusted of trustedAround(settings, folder)) if (await leadsThere(settings, trusted)) return true
  return false
}

/** The same, with no wait: for what is decided as an agent starts. */
export function trustedHereNow(settings: AppSettings | undefined, folder: string): boolean {
  return trustedAround(settings, folder).some((trusted) => {
    const place = settings?.trustedPlaces?.[trusted]
    if (!place) return true
    try {
      return sameFolder(realpathSync.native(trusted), realpathSync.native(place))
    } catch {
      return false
    }
  })
}

/**
 * Whether the person trusted `folder` for `vendor` (one of them, when several are given): here, or
 * in the agent's own record (only read), which `env` may place elsewhere. A worktree is trusted as
 * its repository is, when the repository has it on its list. The folder the app made for a session
 * with no project needs no answer (see madeFolders.ts).
 */
export async function folderTrusted(settings: AppSettings | undefined, vendor: VendorId | readonly VendorId[], folder: string, env: NodeJS.ProcessEnv = {}): Promise<boolean> {
  // Checks start agents in folders they just made: they set this (testData.mjs).
  if (process.env.OYAKATA_TRUST_ALL_FOLDERS === '1' || startedInMadeFolder(folder)) return true
  const vendors: readonly VendorId[] = typeof vendor === 'string' ? [vendor] : vendor
  // Codex is not asked again about a folder it was told not to trust, but that is no trust for the others.
  const only = typeof vendor === 'string' ? undefined : 'trusted'
  const trusts = async (folders: string[]): Promise<boolean> => {
    for (const f of folders) if (await trustedHere(settings, f)) return true
    if (vendors.includes('claude')) {
      const record = recordAt(join(env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'))
      if (folders.some((f) => claudeTrustsFolder(record, f))) return true
    }
    return vendors.includes('codex') && codexKnowsFolder(recordAt(join(env.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')), folders, only)
  }
  // The app's own record of the worktrees it made: the repository, though git no longer says it.
  const origin = madeFrom(folder)
  if (await trusts(origin ? [folder, origin] : [folder])) return true
  const root = await repositoryWithCheckout(folder)
  return root !== null && (await trusts([root]))
}

let settingsNow: AppSettings | undefined
/** The repositories found to be trusted: not asked about again while the folders trusted here stay the same. */
const trustedRepositories = new Set<string>()
/** Those being asked about now: one look at a folder's changes runs several commands. */
const asking = new Map<string, Promise<boolean>>()

/** Told the app's settings each time they change, before anything is read with them. */
export function noteTrustSettings(settings: AppSettings | undefined): void {
  const told = (s: AppSettings | undefined) => JSON.stringify([s?.trustedFolders, s?.trustedPlaces])
  if (told(settings) !== told(settingsNow)) {
    trustedRepositories.clear()
    asking.clear()
  }
  settingsNow = settings
}

/**
 * Whether a preview written in the project at `root` may run: the person trusted that folder, for
 * any agent. One folder of it trusted is not all of it.
 */
export const previewTrusted = (root: string): Promise<boolean> => folderTrusted(settingsNow, ['claude', 'codex'], root)

/** Whether a terminal of `vendor` may start in `folder`: no question is asked for that agent, or it is trusted as for its chat. */
export async function terminalTrusted(settings: AppSettings | undefined, vendor: VendorId, folder: string): Promise<boolean> {
  if (!asksTrustForTerminal(vendor) || process.env.OYAKATA_TRUST_ALL_FOLDERS === '1') return true
  return isHere(folder) ? folderTrusted(settings, vendor, folder) : folderTrustedHere(settings, folder)
}

/**
 * Whether the person said here, in Oyakata, that they trust `folder` or the repository it is a
 * worktree of: no agent's own record counts, nor a folder that needed no answer.
 */
export async function personTrusted(settings: AppSettings | undefined, folder: string): Promise<boolean> {
  if ((await trustedHere(settings, folder)) || (await trustedHere(settings, madeFrom(folder) ?? ''))) return true
  const root = await repositoryWithCheckout(folder)
  return root !== null && (await trustedHere(settings, root))
}

/**
 * The folder the person is asked about before a terminal of `vendor` starts in `folder`, or in a
 * new worktree of its repository; null when nothing is asked.
 */
export async function terminalAsksAbout(vendor: VendorId, folder: string, worktree: boolean): Promise<string | null> {
  const at = worktree && isHere(folder) ? (await repositoryRoot(folder)) ?? folder : folder
  if (await terminalTrusted(settingsNow, vendor, at) || (isHere(at) && mayStartInMadeFolder(at))) return null
  return madeFrom(at) ?? at
}

/**
 * The folder the person is asked about before a scheduled task is saved; null when nothing is
 * asked. Its command runs with nobody there, so it is asked about while they are.
 */
export async function taskAsksAbout(task: Pick<ScheduledTask, 'vendor' | 'background' | 'precheck' | 'schedule' | 'pullRequest' | 'cwd'>): Promise<string | null> {
  if (process.platform !== 'win32' || !runsUnseenCommand(task) || await folderTrusted(settingsNow, ['claude', 'codex'], task.cwd)) return null
  return madeFrom(task.cwd) ?? task.cwd
}

/** Whether `folder` is in the checkout at `top`, and in no other inside it. */
function inCheckoutAt(top: string, folder: string): boolean {
  if (!folderTrustedHere({ commands: {}, trustedFolders: [top] }, folder)) return false
  let at = folder
  while (!existsSync(join(at, '.git')) && dirname(at) !== at) at = dirname(at)
  return sameFolder(at, top)
}

/**
 * Whether the person trusted the repository checked out around `folder`, for any agent: for what
 * the app itself runs there. Trust in a folder of it counts, and a submodule is trusted as the
 * repository it is in.
 */
export async function repositoryTrusted(folder: string): Promise<boolean> {
  // Not kept with the others, which are known by their place: this looks at the folder that is there.
  if (startedInMadeFolder(folder)) return true
  if (process.env.OYAKATA_TRUST_ALL_FOLDERS === '1' || trustedRepositories.has(folder)) return true
  const before = asking.get(folder)
  if (before) return before
  const settings = settingsNow
  const known = async (): Promise<boolean> => {
    if (await folderTrusted(settings, ['claude', 'codex'], folder)) return true
    const around = await git(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--show-superproject-working-tree'], 10_000)
    const [top, outer] = around.ok ? around.out.split(/\r?\n/).filter(Boolean).map((path) => normalize(path)) : []
    if (top) for (const f of settings?.trustedFolders ?? []) if (inCheckoutAt(top, f) && (await leadsThere(settings, f))) return true
    return outer !== undefined && repositoryTrusted(outer)
  }
  const answer = known().then((found) => {
    if (asking.get(folder) === answer) {
      asking.delete(folder)
      // One reached through a link is looked at each time: the link may be led elsewhere.
      if (found && !trustedAround(settings, folder).some((f) => settings?.trustedPlaces?.[f])) trustedRepositories.add(folder)
    }
    return found
  })
  asking.set(folder, answer)
  return answer
}
