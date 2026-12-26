// The worktrees of a repository on another machine, asked for there (see farCalls/worktrees.ts) and
// answered as those of this computer are: a path from there gets its machine back at its head (see
// place.ts in @oyakata/core). While that machine is not connected the reads throw, which says
// something else than null: no repository, or no worktree.
//
// Which worktrees there the app made is kept here, in a file of the app's data beside the one for
// this computer (see Made in worktrees.ts), whose older versions drop what is not a path here. Only
// those are looked into and deleted, each with the mark it carries there (worktreeMark.ts).

import { machineKey, parsePlace, placePlatform, placeText, projectKey, type AppSettings, type Machine, type PullRequestToWorkOn, type SessionWorktree } from '@oyakata/core'
import type { CreateWorktreeResult, MakeWorktreeAgainResult, RemoveWorktreeResult, StartingPoints, WorktreeList, WorktreeState } from '../shared/api'
import type { ArchiveRunning } from './archiveRun'
import type { Bases, MarkedTree, PullRequestThere, SourceThere, worktreeCalls } from './farCalls/worktrees'
import { askMachine, type FarAnswer } from './farFolder'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { fetchPacked } from './moveBack'
import type { PackAsked, Packed, SendsAsked, SendsOut } from './moveOut'
import type { MoveSource } from './moveSource'
import type { MoveIn, MoveTarget } from './moveTarget'
import type { CleanupKeptReason, WorktreeOptions } from './worktrees'

const APART = 'That machine is not connected.'
const CUT_OFF = 'That machine is not connected, or was cut off before it answered. The worktree may be there all the same.'

const CUT_OFF_COMMAND = 'That machine is not connected, or was cut off before the command ended. It may still run there.'

let madeFile = ''
/** Those the app made, by their places. */
let made: MarkedTree[] = []

/** Where the list is kept; read once the app knows its data folder. */
export function startFarWorktrees(file: string): void {
  madeFile = file
  try {
    const raw = readJsonKeepingUnreadable(file)
    made = Array.isArray(raw)
      ? raw.filter((m): m is MarkedTree => !!m && [m.root, m.path, m.branch, m.mark].every((v) => typeof v === 'string') && !!parsePlace(m.root)?.machine && !!parsePlace(m.path)?.machine)
      : []
  } catch {
    made = []
  }
}

function setMade(now: MarkedTree[]): void {
  made = now
  if (!madeFile) return
  try {
    writeFileInPlaceSync(madeFile, JSON.stringify(made, null, 2))
  } catch {
    // Kept in memory; written with the next change, or not in this run where the file could not be read.
  }
}

export const samePlace = (a: string, b: string): boolean => projectKey(a, process.platform) === projectKey(b, process.platform)

/** The worktree the page names, when the app made it on another machine. */
export function madeFarWorktree(root: unknown, path: unknown, branch: unknown): MarkedTree | null {
  if (typeof root !== 'string' || typeof path !== 'string') return null
  return made.find((m) => m.branch === branch && samePlace(m.root, root) && samePlace(m.path, path)) ?? null
}

const machineOf = (place: string): Machine => parsePlace(place)!.machine!
const pathOf = (place: string): string => parsePlace(place)!.path
const there = (tree: MarkedTree): MarkedTree => ({ ...tree, root: pathOf(tree.root), path: pathOf(tree.path) })

/** What a machine answers of `folder`; throws while it is not connected, and null when it failed there. */
async function ask<T>(folder: string, call: keyof typeof worktreeCalls, ...more: unknown[]): Promise<T | null> {
  const answer = await askMachine<T | null>(folder, call, (path) => [path, ...more])
  if (answer.ok) return answer.value
  if (answer.why === 'apart') throw new Error(APART)
  // Without the folder: a path names what the person works on.
  console.warn(`${call} failed on another machine: ${answer.message}`)
  return null
}

/** The branches set to start from, for the repositories on the machine of `folder`. */
const basesFor = (folder: string, settings: AppSettings | undefined): Bases =>
  (settings?.repositoryPreferences ?? []).flatMap((p) => (p.base && machineKey(p.folder) === machineKey(folder) ? [[pathOf(p.folder), p.base] as [string, string]] : []))

export async function farRepositoryRoot(folder: string): Promise<string | null> {
  const root = await ask<string>(folder, 'worktrees:root')
  return root && placeText(machineOf(folder), root)
}

/** The folders Codex there may keep its trust in this one under, as they are written there; null while that is not told. */
export const farTrustRecordPlaces = (folder: string): Promise<string[] | null> => ask<string[]>(folder, 'worktrees:trust-records').catch(() => null)

export async function listFarWorktrees(folder: string): Promise<WorktreeList | null> {
  const list = await ask<WorktreeList>(folder, 'worktrees:list')
  const at = (path: string) => placeText(machineOf(folder), path)
  return list && { ...list, root: at(list.root), worktrees: list.worktrees.map((tree) => ({ ...tree, path: at(tree.path) })) }
}

export async function farWorktreeOf(folder: string): Promise<SessionWorktree | null> {
  const tree = await ask<SessionWorktree>(folder, 'worktrees:of')
  return tree && { ...tree, root: placeText(machineOf(folder), tree.root), path: placeText(machineOf(folder), tree.path) }
}

export async function farStartingPoints(folder: string, settings: AppSettings | undefined): Promise<StartingPoints | null> {
  const points = await ask<StartingPoints>(folder, 'worktrees:from', basesFor(folder, settings))
  return points && { ...points, root: placeText(machineOf(folder), points.root) }
}

export async function farWorktreeHasChanges(root: string, path: string): Promise<boolean> {
  if (machineKey(root) !== machineKey(path)) return false
  const dirty = await ask<boolean>(root, 'worktrees:has-changes', pathOf(path))
  // Not told is not clean, as for one on this computer (worktreeHasChanges in worktrees.ts).
  if (dirty === null) throw new Error('That machine could not read the changes.')
  return dirty
}

/**
 * Makes one in the repository of `folder` there. Always in the repository's own folder for
 * worktrees: the folder of the settings is one of this computer. `pr`: on the branch of this pull
 * request, which the person agreed that machine may be told of (see farRepositories.ts).
 */
export async function createFarWorktree(folder: string, options: WorktreeOptions, settings: AppSettings | undefined, pr?: PullRequestToWorkOn): Promise<CreateWorktreeResult> {
  const { folder: _here, pullRequest: _asked, ...asked } = options
  const told: PullRequestThere | undefined = pr && { number: pr.number, branch: pr.branch, fork: pr.fork, repo: pr.repo, head: pr.head }
  return noteMade(folder, await askMachine<MadeThere>(folder, told ? 'worktrees:create-for-pull-request' : 'worktrees:create', (path) => [path, asked, told ?? basesFor(folder, settings)]))
}

/**
 * Has that machine know that one just made there was heard of: until then it takes it back when the
 * connection is cut. False when it did, or could not be told: it may be there or not.
 */
async function claimed(folder: string, mark: string): Promise<boolean> {
  const answer = await askMachine<boolean>(folder, 'worktrees:claim', (path) => [path, mark])
  return answer.ok && answer.value
}

type MadeThere = Exclude<CreateWorktreeResult, { ok: true }> | (Extract<CreateWorktreeResult, { ok: true }> & { mark: string })

/** What the repository of `folder` there has of the one a conversation comes from (see moveTarget.ts), its paths as they are there. */
export const farMoveTarget = (folder: string, from: Pick<MoveSource, 'first' | 'recent' | 'branch'>): Promise<MoveTarget | null> => ask<MoveTarget>(folder, 'worktrees:move-look', from)

/** Makes the worktree there that a conversation goes on in (see moveTarget.ts). */
export async function moveInFar(folder: string, given: MoveIn): Promise<CreateWorktreeResult> {
  return noteMade(folder, await askMachine<MadeThere>(folder, 'worktrees:move-in', (path) => [path, given]))
}

/** Takes back one made there at `path` for a conversation that did not come to be in it. False when it may still be there. */
export async function takeBackFar(path: string, given: Pick<MoveIn, 'branch' | 'commit'>): Promise<boolean> {
  const tree = made.find((m) => samePlace(m.path, path))
  const answer = tree && (await askMachine<boolean>(tree.root, 'worktrees:move-take-back', () => [there(tree), given]))
  if (!answer?.ok || !answer.value) return false
  setMade(made.filter((m) => m !== tree))
  return true
}

/** What a conversation there would come back with (see moveOut.ts); null when it could not be looked at. */
export const farMoveSource = (folder: string, conversation: string, carried?: string, codex = false): Promise<SourceThere | null> => ask<SourceThere>(folder, 'worktrees:move-source', conversation, carried, codex)

/** Which commits of it would come (see sendsOut in moveOut.ts); null when that could not be told. */
export const farMoveSends = (folder: string, asked: SendsAsked): Promise<SendsOut | null> => ask<SendsOut>(folder, 'worktrees:move-sends', asked)

/** Has it got ready there and fetches it into `into`, an empty folder of the app's; throws when it did not all come. */
export async function fetchFromFar(folder: string, asked: PackAsked, into: string): Promise<{ record: string; bundle: string | null; changes: string | null }> {
  const said = async <T>(call: `worktrees:move-${string}`, ...more: unknown[]): Promise<T> => {
    const answer = await askMachine<T>(folder, call, (path) => [path, ...more])
    if (answer.ok) return answer.value
    throw new Error(answer.why === 'apart' ? APART : answer.message)
  }
  const packed = await said<Packed>('worktrees:move-pack', asked)
  try {
    return { ...(await fetchPacked(packed, into, (name, at) => said<string>('worktrees:move-read', asked.id, name, at))), changes: packed.changes }
  } finally {
    // Not told of it, it goes with the worker there.
    await said('worktrees:move-done', asked.id).catch(() => {})
  }
}

/** Takes back the files sent there for a move that failed; false when that machine could not be asked. */
export const forgetSentTo = async (folder: string, paths: string[]): Promise<boolean> => (await askMachine(folder, 'worktrees:move-forget', (path) => [path, paths])).ok

async function noteMade(folder: string, answer: FarAnswer<MadeThere>): Promise<CreateWorktreeResult> {
  if (!answer.ok) return { ok: false, error: answer.why === 'apart' ? CUT_OFF : answer.message }
  if (!answer.value.ok) return answer.value
  const { mark, ...rest } = answer.value
  if (!(await claimed(folder, mark))) return { ok: false, error: CUT_OFF }
  const at = (path: string) => placeText(machineOf(folder), path)
  const tree = { ...rest, root: at(rest.root), path: at(rest.path), cwd: at(rest.cwd) }
  setMade([...made.filter((m) => !samePlace(m.path, tree.path)), { root: tree.root, path: tree.path, branch: tree.branch, mark, ...(tree.keepsBranch ? { keepBranch: true as const } : {}) }])
  return tree
}

/** Those found gone, by their places: what a machine said last holds while it is not connected. */
const gone = new Set<string>()

/** Of these folders on other machines, those that are not there. */
export async function missingFarFolders(folders: readonly string[]): Promise<string[]> {
  const byMachine = new Map<string | null, string[]>()
  for (const place of folders) byMachine.set(machineKey(place), [...(byMachine.get(machineKey(place)) ?? []), place])
  await Promise.all([...byMachine.values()].map(async (places) => {
    const answer = await askMachine<string[]>(places[0]!, 'worktrees:missing', () => places.map(pathOf))
    if (answer.ok) for (const place of places) gone[answer.value.includes(pathOf(place)) ? 'add' : 'delete'](place)
  }))
  return folders.filter((place) => gone.has(place))
}

/** Makes a session's worktree there again, where it was (see makeWorktreeAgain in worktrees.ts). */
export async function makeFarWorktreeAgain(tree: SessionWorktree): Promise<MakeWorktreeAgainResult> {
  const { root, path, branch } = tree
  if (machineKey(root) !== machineKey(path)) return { ok: false, error: 'Not a worktree.' }
  const answer = await askMachine<MakeWorktreeAgainResult & { mark?: string }>(root, 'worktrees:again', (at) => [at, pathOf(path), branch, !tree.existing])
  if (!answer.ok) return { ok: false, error: answer.why === 'apart' ? CUT_OFF : answer.message }
  if (!answer.value.ok) return answer.value
  const { mark, ...again } = answer.value
  if (mark && !(await claimed(root, mark))) return { ok: false, error: CUT_OFF }
  gone.delete(path)
  if (mark) setMade([...made.filter((m) => !samePlace(m.path, path)), { root, path, branch, mark, ...(tree.keepsBranch ? { keepBranch: true as const } : {}) }])
  return again
}

/** What the repository at `root` there is called on GitHub (see githubNameAt); throws while that machine is not connected. */
export const farGithubName = (root: string): Promise<string | null> => ask<string>(root, 'worktrees:github')

/** As headOfOurs says it, of a repository there. */
export const farHeadOfOurs = (root: string, head: string): Promise<boolean | undefined> =>
  ask<boolean>(root, 'worktrees:head-of-ours', head).then((ours) => ours ?? undefined, () => undefined)

/** The text of the oyakata.yaml of a repository there. */
export const farRepoFile = (root: string): Promise<string | null> => ask<string>(root, 'worktrees:repo-file')

/** The worktree as a command that runs there for it is told of it: by its paths there, as that system writes them. */
export function pathsThere(tree: Pick<MarkedTree, 'root' | 'path'>): { root: string; path: string } {
  const written = (place: string) => (placePlatform(place, '') === 'win32' ? pathOf(place).replaceAll('/', '\\') : pathOf(place))
  return { root: written(tree.root), path: written(tree.path) }
}

/** Runs a project's archive command in one the app made (see archiveRun.ts). */
export function runFarArchive(tree: MarkedTree, command: string, timeoutMs: number): ArchiveRunning {
  const ended = askMachine<Awaited<ArchiveRunning['ended']>>(tree.root, 'worktrees:archive', () => [there(tree), command, timeoutMs])
    .then((answer) => (answer.ok ? answer.value : { ok: false as const, why: 'failed' as const, output: answer.why === 'apart' ? CUT_OFF_COMMAND : answer.message }))
  return { ended, stop: () => void askMachine(tree.root, 'worktrees:archive-stop', () => [there(tree)]) }
}

/** What deleting one the app made would lose. `used`, here and below: the folders of the other sessions. */
export async function farWorktreeState(tree: MarkedTree, used: readonly string[]): Promise<WorktreeState> {
  const none: WorktreeState = { changes: [], ignored: [], unmerged: null }
  const answer = await askMachine<WorktreeState>(tree.root, 'worktrees:state', () => [there(tree), onTheMachineOf(tree, used)])
  if (answer.ok) return answer.value
  return answer.why === 'apart' ? { ...none, kept: 'apart' } : { ...none, unread: true }
}

export async function farWorktreeLinks(tree: MarkedTree): Promise<string[]> {
  const answer = await askMachine<string[]>(tree.root, 'worktrees:links', () => [there(tree)])
  return answer.ok ? answer.value : []
}

const onTheMachineOf = (tree: MarkedTree, places: readonly string[]): string[] =>
  places.filter((place) => machineKey(place) === machineKey(tree.root)).map(pathOf)

/**
 * Whether an archived session's worktree there can go, as one here is checked (see
 * checkArchivedWorktree); null when it is gone already.
 */
export async function checkFarArchived(tree: MarkedTree, used: readonly string[]): Promise<{ head: string } | { reason: CleanupKeptReason } | null | 'apart'> {
  const answer = await askMachine<{ head: string } | { reason: CleanupKeptReason } | null>(tree.root, 'worktrees:archived', () => [there(tree), onTheMachineOf(tree, used)])
  if (answer.ok) return answer.value
  return answer.why === 'apart' ? 'apart' : { reason: 'other' }
}

/** Takes it away; `apart` when that is not known: the machine was cut off, before it was done or after. */
export async function cleanFarArchived(tree: MarkedTree, used: readonly string[], head: string, merged: boolean): Promise<{ removed: boolean; branchDeleted: boolean } | 'apart'> {
  const answer = await askMachine<{ removed: boolean; branchDeleted: boolean }>(tree.root, 'worktrees:archived-clean', () => [there(tree), onTheMachineOf(tree, used), head, merged])
  if (!answer.ok) return answer.why === 'apart' ? 'apart' : { removed: false, branchDeleted: false }
  if (answer.value.removed) setMade(made.filter((m) => m !== tree))
  return answer.value
}

export async function removeFarWorktree(tree: MarkedTree, options: { discardChanges: boolean; dropBranch: boolean }, used: readonly string[]): Promise<RemoveWorktreeResult> {
  const answer = await askMachine<RemoveWorktreeResult>(tree.root, 'worktrees:remove', () => [there(tree), options, onTheMachineOf(tree, used)])
  if (!answer.ok) return { ok: false, reason: 'error', error: answer.why === 'apart' ? CUT_OFF : answer.message }
  if (answer.value.ok) setMade(made.filter((m) => m !== tree))
  return answer.value
}
