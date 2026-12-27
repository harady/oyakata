// The open pull requests of every repository the app's sessions work in, for the items' page: those of
// the sessions (as `oyakata pr list` tells them), and with them those the person opened or is asked to
// review. Read when the page is shown, never by itself.

import { basename } from 'node:path'
import { autoFixWillAsk, isHere, parseState, pullRequestRepository, SEARCHED_MOST, type ListedPullRequest } from '@oyakata/core'
import type { FolderBranch, PullRequestsOverview } from '../shared/api'
import { appState } from './appState'
import { githubRepositoryOf } from './changePublish'
import { farRepositoryName } from './farRepositories'
import { farRepositoryRoot } from './farWorktrees'
import { folderBranches, FOLDERS_MOST, folderRepositories } from './folderBranches'
import { githubNameAt } from './githubName'
import { keepSearched, knownPullRequest, personalPullRequests, pullRequestsOfSessions } from './pullRequests'
import { pullRequestWatches } from './pullRequestWatching'
import { sessionWatcher } from './pullRequestWatches'

/** Asked again sooner than this (another window, the page shown again), the last answer is given. */
const FRESH_MS = 20_000
let last: { at: number; reply: PullRequestsOverview } | undefined
let reading: Promise<PullRequestsOverview> | undefined

/** `owner/name` on github.com by main folder, null for one not there, undefined where its machine has not said; found again when the person asks anew. */
const names = new Map<string, string | null | undefined>()
/** The one gh takes for it, which for a fork is where it was made from; found again with those. */
const parents = new Map<string, string | null>()

async function parentOf(root: string): Promise<string | null> {
  if (!parents.has(root)) parents.set(root, await githubNameAt(root).catch(() => null))
  return parents.get(root) ?? null
}

async function nameOf(root: string): Promise<string | null | undefined> {
  // One on another machine is asked again each time: it may not have been connected.
  if (!isHere(root)) names.set(root, await farRepositoryName(root))
  else if (!names.has(root)) names.set(root, await githubRepositoryOf(root).catch(() => null))
  return names.get(root)
}

/** Repositories whose names are asked of git at a time: each starts programs, and there may be dozens. */
const NAMED_AT_ONCE = 6
async function inTurns<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  for (let i = 0; i < all.length; i += NAMED_AT_ONCE) done.push(...await Promise.all(all.slice(i, i + NAMED_AT_ONCE).map(work)))
  return done
}

/** The repositories of sessions in ordinary folders, and the folders whose machine did not say which they are in. */
async function ordinaryFolders(folders: readonly string[], again: boolean): Promise<{ roots: string[]; unread: string[]; branches: Record<string, FolderBranch> }> {
  const unread: string[] = []
  const here = await folderRepositories(folders.filter(isHere), again)
  const branches: Record<string, FolderBranch> = {}
  const inOne = Object.keys(here)
  for (let i = 0; i < inOne.length; i += FOLDERS_MOST) Object.assign(branches, await folderBranches(inOne.slice(i, i + FOLDERS_MOST)))
  const far = await Promise.all(folders.filter((f) => !isHere(f)).map((f) => farRepositoryRoot(f).catch(() => { unread.push(f); return null })))
  return { roots: [...new Set([...Object.values(here), ...far.filter((root) => root !== null)])], unread, branches }
}

/** The window puts each one in its group: it knows how the sessions are now. */
export function pullRequestsOverview(again: boolean): Promise<PullRequestsOverview> {
  // Asked anew while one is read (just after a merge, say): that one may have been too early.
  if (reading) return again ? reading.then(() => pullRequestsOverview(true), () => pullRequestsOverview(true)) : reading
  if (!again && last && Date.now() - last.at < FRESH_MS) return Promise.resolve(last.reply)
  reading = read(again).then((reply) => {
    last = { at: Date.now(), reply }
    return reply
  }).finally(() => (reading = undefined))
  return reading
}

async function read(again: boolean): Promise<PullRequestsOverview> {
  const state = parseState(appState())
  if (!state) return { list: [], unread: [] }
  if (again) {
    names.clear()
    parents.clear()
  }
  const folders = [...new Set(state.sessions.flatMap((s) => (s.worktree || s.draft || s.archived ? [] : [s.cwd])))]
  const ordinary = await ordinaryFolders(folders, again)
  const { list, unread, roots: branchRoots, unreadRoots } = await pullRequestsOfSessions(state.sessions, () => undefined, again ? 0 : undefined, ordinary.branches)
  const roots = [...new Set([...branchRoots, ...ordinary.roots])]
  const named = await inTurns(roots, nameOf)
  // The repository a fork was made from: where no branch of one's own is checked out, nothing else tells of it.
  const forked = await inTurns(ordinary.roots.filter(isHere), async (root) => [root, await parentOf(root)] as const)
  // Where its pull requests are is not always where it is pushed to (a fork), so those found count too.
  const repositories = new Map<string, string>()
  /** The main folder of each repository: the first, when there is more than one. */
  const rootOf = new Map<string, string>()
  const offer = (name: string, root: string) => {
    const had = rootOf.get(name.toLowerCase())
    // One here comes before one on another machine.
    if (!had || (isHere(root) && !isHere(had))) rootOf.set(name.toLowerCase(), root)
  }
  for (const [i, name] of named.entries()) if (name) {
    repositories.set(name.toLowerCase(), name)
    offer(name, roots[i]!)
  }
  for (const [root, name] of forked) if (name) {
    repositories.set(name.toLowerCase(), name)
    offer(name, root)
  }
  for (const pr of list) {
    const at = pullRequestRepository(pr.url)
    if (!at) continue
    const name = `${at.owner}/${at.name}`
    repositories.set(name.toLowerCase(), name)
    if (pr.at) offer(name, pr.at.root)
  }
  const personal = await personalPullRequests([...repositories.values()])
  const byUrl = new Map<string, ListedPullRequest>(list.map((pr) => [pr.url.toLowerCase(), pr]))
  for (const { pullRequest, reviewRequested, head, ...said } of personal.list) {
    // GitHub's search may still give one merged or closed a moment ago.
    if (pullRequest.state !== 'open' && pullRequest.state !== 'draft') continue
    const key = pullRequest.url.toLowerCase()
    const had = byUrl.get(key)
    const at = pullRequestRepository(pullRequest.url)
    // Read a moment later than the sessions' own, so what it says of one counts.
    byUrl.set(key, {
      root: at ? rootOf.get(`${at.owner}/${at.name}`.toLowerCase()) : undefined,
      ...(had ?? { number: pullRequest.number, url: pullRequest.url, sessions: [], author: said.author }),
      title: pullRequest.title ?? had?.title, draft: pullRequest.state === 'draft', reviewRequested, updatedAt: said.updatedAt,
      ...(reviewRequested ? {} : { mine: true }), ...(head ? { head } : {}),
      checks: said.checks ?? had?.checks, mergeable: said.mergeable ?? had?.mergeable, review: said.review ?? had?.review,
    })
  }
  // Its view asks by repository and number: only where that is this one, not one of a fork with the same number.
  for (const { pullRequest } of personal.list) {
    const root = byUrl.get(pullRequest.url.toLowerCase())?.root
    if (root) keepSearched(root, pullRequest)
  }
  const viewOf = (pr: ListedPullRequest): { view?: string } => {
    const root = [pr.at?.root, pr.root].find((r) => r && knownPullRequest(r, pr.number)?.url.toLowerCase() === pr.url.toLowerCase())
    return root ? { view: root } : {}
  }
  // Where Auto-fix is on and has yet to ask about these failures, nothing is to be done but wait for it.
  const watches = pullRequestWatches()?.all() ?? []
  const willAsk = (pr: ListedPullRequest) => watches.some((w) => w.number === pr.number && w.root === pr.at?.root && pr.sessions.some((s) => w.by === sessionWatcher(s.id)) && autoFixWillAsk(w.memory, pr.checks))
  // A repository that is not on GitHub has none to read: that is no failure. One on a machine that does not answer may have some.
  // By its folder, not by the folder's name, which another repository may have too.
  const notRead = [...new Set([...unreadRoots.filter((root) => names.get(root)), ...roots.filter((_, i) => named[i] === undefined), ...ordinary.unread].map((root) => basename(root)).concat(unread.slice(unreadRoots.length)))]
  const narrow = [...repositories].flatMap(([key, name]) => { const root = rootOf.get(key); return root ? [{ name, root }] : [] }).sort((a, b) => a.name.localeCompare(b.name))
  return { repositories: narrow, list: [...byUrl.values()].map((pr) => ({ ...pr, ...viewOf(pr), ...(willAsk(pr) ? { autoFix: true } : {}) })), unread: notRead, ...(personal.cut ? { cut: SEARCHED_MOST } : {}), ...(personal.error ? { error: personal.error } : {}) }
}
