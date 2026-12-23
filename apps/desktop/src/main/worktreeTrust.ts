// Whether a worktree may be made in a repository: the person says first that they trust it, as
// before a chat starts there. Every way to make one comes here.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanProjectFolders, codexKnowsFolder, folderTrustedHere, parseState } from '@oyakata/core'
import type { CreateWorktreeResult } from '../shared/api'
import { appState } from './appState'
import { isFar } from './farFiles'
import { farRepositoryRoot, samePlace } from './farWorktrees'
import { folderTrusted, recordAt, TRUST_FIRST } from './folderTrust'
import { repositoryRoot, sameFolder } from './worktrees'

/**
 * Why no worktree is made in the repository of `folder` yet; null when one may be. `trusted`: the
 * repository the person just said they trust, before the saved settings show it. One trusted for any
 * agent will do. So will one the app has a session's worktree of, which it
 * made before it asked: a scheduled task there goes on with nobody to answer. On another machine only
 * what the person said in this app counts, as for a chat there, and it is asked for there, so this
 * throws while that machine is not connected.
 */
export async function worktreeNeedsTrust(folder: string, trusted?: string): Promise<Extract<CreateWorktreeResult, { ok: false }> | null> {
  const state = parseState(appState())
  if (isFar(folder)) {
    const there = await farRepositoryRoot(folder)
    return !there || (trusted && samePlace(trusted, there)) || folderTrustedHere(state?.settings, there) ? null : { ok: false, error: TRUST_FIRST, trust: there }
  }
  const root = await repositoryRoot(folder)
  if (!root || (trusted && sameFolder(trusted, root))) return null
  if (state?.sessions.some((s) => s.worktree && !s.worktree.existing && [s.worktree, ...(s.worktree.others ?? [])].some((tree) => sameFolder(tree.root, root)))) return null
  if (await folderTrusted(state?.settings, 'claude', root)) return null
  // Codex starts in a folder it was told not to trust, so only a folder it trusts counts here.
  if (codexKnowsFolder(recordAt(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')), [root], 'trusted')) return null
  return { ok: false, error: TRUST_FIRST, trust: root }
}

/**
 * Which of a project's other folders (`asked`) may have a worktree made with the one of `folder`:
 * those trusted, in a repository that is too: one folder of a repository trusted is not all of it.
 * `untrusted`: the repositories left out for that.
 */
export async function othersForWorktrees(folder: string, asked: unknown): Promise<{ others: string[]; untrusted: string[] }> {
  const settings = parseState(appState())?.settings
  const others: string[] = []
  const untrusted: string[] = []
  // A folder in the session's own repository is in its worktree.
  const own = (await repositoryRoot(folder)) ?? undefined
  for (const other of (Array.isArray(asked) ? cleanProjectFolders(asked) ?? [] : []).filter((f) => folderTrustedHere(settings, f))) {
    const root = (await worktreeNeedsTrust(other, own))?.trust
    if (!root) others.push(other)
    else if (!untrusted.some((u) => sameFolder(u, root))) untrusted.push(root)
  }
  return { others, untrusted }
}
