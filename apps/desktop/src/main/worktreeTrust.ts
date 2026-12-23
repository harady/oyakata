// Whether a worktree may be made in a repository: the person says first that they trust it, as
// before a chat starts there. Every way to make one comes here.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanProjectFolders, codexKnowsFolder, folderTrustedHere, parseState, type PullRequestToWorkOn } from '@oyakata/core'
import type { CreateWorktreeResult } from '../shared/api'
import { appState } from './appState'
import { isFar } from './farFiles'
import { farRepositoryRoot, samePlace } from './farWorktrees'
import { folderTrusted, recordAt, TRUST_FIRST, trustedHere } from './folderTrust'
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
  if (isFar(folder)) {
    const there = await farRepositoryRoot(folder)
    // Read once that machine has answered: what is trusted there may have changed with it (see machineIdentity.ts).
    return !there || (trusted && samePlace(trusted, there)) || folderTrustedHere(parseState(appState())?.settings, there) ? null : { ok: false, error: TRUST_FIRST, trust: there }
  }
  const state = parseState(appState())
  const root = await repositoryRoot(folder)
  if (!root || (trusted && sameFolder(trusted, root))) return null
  if (state?.sessions.some((s) => s.worktree && !s.worktree.existing && [s.worktree, ...(s.worktree.others ?? [])].some((tree) => sameFolder(tree.root, root)))) return null
  if (await folderTrusted(state?.settings, 'claude', root)) return null
  // Codex starts in a folder it was told not to trust, so only a folder it trusts counts here.
  if (codexKnowsFolder(recordAt(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')), [root], 'trusted')) return null
  return { ok: false, error: TRUST_FIRST, trust: root }
}

/**
 * Why no worktree is made on a pull request yet; null when one may be. A worktree is trusted as its
 * repository is, and who may push there wrote what is on its branches; what comes from a fork,
 * anyone wrote. `trusted`: the one the person just said they trust, by its address and the commit it
 * was at when they were asked: with another commit, they are asked again.
 */
export function pullRequestNeedsTrust(pr: PullRequestToWorkOn, trusted: unknown): Extract<CreateWorktreeResult, { ok: false }> | null {
  // Checks that ask nothing of folders ask nothing here either (testData.mjs).
  const { url, head } = (trusted && typeof trusted === 'object' ? trusted : {}) as { url?: unknown; head?: unknown }
  const same = url === pr.url
  if (!pr.fork || process.env.OYAKATA_TRUST_ALL_FOLDERS === '1') return null
  // Without its commit there is nothing an answer could hold for.
  if (!pr.head) return { ok: false, error: 'The pull request could not be read.' }
  if (same && head === pr.head) return null
  return { ok: false, error: 'This pull request comes from a fork and is not trusted yet.', trustPullRequest: { number: pr.number, title: pr.title, url: pr.url, ...(pr.author ? { author: pr.author } : {}), head: pr.head, ...(same ? { changed: true as const } : {}) } }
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
  for (const other of Array.isArray(asked) ? cleanProjectFolders(asked) ?? [] : []) {
    if (!(await trustedHere(settings, other))) continue
    const root = (await worktreeNeedsTrust(other, own))?.trust
    if (!root) others.push(other)
    else if (!untrusted.some((u) => sameFolder(u, root))) untrusted.push(root)
  }
  return { others, untrusted }
}
