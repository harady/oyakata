// What the app may ask of the worktrees of a repository on another machine. Runs there, with the
// same code as for a folder of this computer (worktrees.ts). A folder is asked about before a
// session is started in it, so these are not held to the sessions' folders as the calls of the
// other tables are. They read the names and branches of worktrees, and a repository's oyakata.yaml;
// what is in a worktree is looked at, a command is run in it and it is deleted only when it carries
// the mark it was given as it was made (worktreeMark.ts).

import { existsSync } from 'node:fs'
import { basename, normalize } from 'node:path'
import { isValidVendorSessionId, isWorkedIn, type PullRequestToWorkOn } from '@oyakata/core'
import type { CreateWorktreeResult, MakeWorktreeAgainResult, MoveSends, RemoveWorktreeResult, WorktreeState } from '../../shared/api'
import { archiveRuns, runArchive, type ArchiveEnd } from '../archiveRun'
import { realChosenPlace } from '../drivePath'
import { startClone } from '../gitCloneStart'
import { githubNameAt } from '../githubName'
import { isLocalPath } from '../pathChecks'
import { claudeInOwnWorktree } from '../chatRead'
import { cloneForApp, cloneProgressOf, stopClone } from '../clonesThere'
import { handOverBytes, readCodexHandOver } from '../codexHandOver'
import { forgetOut, packOut, readOut, recordBytes, sendsOut, type OutName, type PackAsked, type SendsAsked } from '../moveOut'
import { lookAtSource, type SourceLook } from '../moveSource'
import { tellPlaces } from '../realPlaces'
import { trustRecordPlaces } from '../trustRecords'
import { placesTold } from '../../shared/placesTold'
import { forgetSent, lookAtTarget, moveIn, takeBackMove, type MoveIn } from '../moveTarget'
import { headOfOurs } from '../pullRequestWatches'
import { readRepoFile } from '../repoSetupText'
import { awaitClaim, claimWorktree } from '../unclaimedWorktrees'
import { markedWorktree, markWorktree } from '../worktreeMark'
import { checkArchivedWorktree, cleanArchivedWorktree, createWorktree, createWorktreeForPullRequest, git, listWorktrees, makeWorktreeAgain, matchesCheckoutLocation, missingFolders, removeWorktree, repositoryRoot, sameFolder, startingPoints, worktreeHasChanges, worktreeLinks, worktreeOf, worktreeOptionsFrom, worktreeState, type CleanupKeptReason } from '../worktrees'

/** The branches the person set for repositories there to start from, each with its repository. */
export type Bases = [root: string, base: string][]
const baseOf = (bases: unknown) => (root: string): string | undefined => (bases as Bases).find(([of]) => sameFolder(of, root))?.[1]

/** A worktree made there for the app, as its list has it, by the paths there. */
export interface MarkedTree {
  root: string
  path: string
  branch: string
  mark: string
  /** Its branch was there already: it is never deleted with the worktree. */
  keepBranch?: true
}

/** What a conversation there would come back with: `recordBytes`, how long it is, null when there is none; `entered`, Claude is in a worktree it entered by itself. */
export interface SourceThere {
  look: SourceLook
  recordBytes: number | null
  entered: boolean
  compacted?: MoveSends['compacted']
}

const onItsDisks = ({ root, path }: MarkedTree): boolean => isLocalPath(root) && isLocalPath(path)

/** What that machine is told of a pull request: what its git fetches it by, and no more. */
export type PullRequestThere = Pick<PullRequestToWorkOn, 'number' | 'branch' | 'fork' | 'repo' | 'head'>

/** Gives a worktree just made the mark it is known by. */
async function marked(made: CreateWorktreeResult): Promise<CreateWorktreeResult & { mark?: string }> {
  if (!made.ok) return made
  const mark = await markWorktree(made.path)
  // Without it, it could not be told from another later: it is not left behind unknown.
  if (mark) return { ...made, mark }
  await removeWorktree(made.root, made.path, made.branch, { discardChanges: true, dropBranch: true, keepBranch: made.keepsBranch === true })
  return { ok: false, error: 'The worktree could not be written to.' }
}

/** Has one just made wait for the app to hear of it (see unclaimedWorktrees.ts). */
async function untilHeard<T extends CreateWorktreeResult & { mark?: string }>(making: Promise<T>, takeBack: (made: Extract<CreateWorktreeResult, { ok: true }>) => Promise<unknown> = (made) => removeWorktree(made.root, made.path, made.branch, { discardChanges: true, dropBranch: true, keepBranch: made.keepsBranch === true })): Promise<T> {
  const made = await making
  if (made.ok && made.mark) void awaitClaim(made.mark, made.path, () => takeBack(made))
  return made
}

/** Those that make a worktree: begun, one is made to its end when the app is gone, and then taken back. */
export const MAKING: ReadonlySet<string> = new Set(['worktrees:create', 'worktrees:create-for-pull-request', 'worktrees:move-in', 'worktrees:again'])

/** Whether another session works in a worktree, by any name of its folder (`used`: their folders), or that cannot be told. */
async function workedIn(path: string, used: readonly unknown[]): Promise<'used' | 'unsure' | null> {
  const folders = used.filter(isLocalPath)
  const found = isWorkedIn(path, folders, placesTold([path, ...folders], await tellPlaces([path, ...folders], realChosenPlace)))
  return found === null ? 'unsure' : found ? 'used' : null
}

/**
 * An archived session's worktree as it is on the disks there, for the checks of worktrees.ts; null
 * when it is not the one the app made, or another session works in it or may do so.
 */
async function archivedAt(tree: MarkedTree, used: readonly unknown[]) {
  const { root, path, branch, mark } = tree
  if (!onItsDisks(tree) || (await markedWorktree(root, path, mark)) !== 'there') return null
  const real = (folder: string) => realChosenPlace(folder).catch(() => null)
  const [realRoot, realPath] = await Promise.all([root, path].map(real))
  if (!realRoot || !realPath || !matchesCheckoutLocation(root, path, realRoot, realPath)) return null
  if (await workedIn(path, used)) return null
  return { root: realRoot, path: realPath, branch, savedPath: path }
}

/** The archive commands running now, by the mark of their worktree. */
const archiving = archiveRuns()

export const worktreeCalls = {
  /** A repository cloned into a folder the person picked, by the git there (see clonesThere.ts). */
  'worktrees:clone': (parent: unknown, address: unknown, word: unknown) => cloneForApp(parent, address, word, startClone),
  'worktrees:clone-progress': (word: unknown) => cloneProgressOf(word),
  'worktrees:clone-stop': (word: unknown) => stopClone(word),
  'worktrees:root': (folder: unknown) => (isLocalPath(folder) ? repositoryRoot(folder) : null),
  /** The folders Codex there may keep its trust in this one under (see trustRecords.ts). */
  'worktrees:trust-records': (folder: unknown) => (isLocalPath(folder) ? trustRecordPlaces(folder) : null),
  'worktrees:list': (folder: unknown) => (isLocalPath(folder) ? listWorktrees(folder) : null),
  'worktrees:of': (folder: unknown) => (isLocalPath(folder) ? worktreeOf(folder) : null),
  'worktrees:from': (folder: unknown, bases: unknown) => (isLocalPath(folder) ? startingPoints(folder, baseOf(bases)) : null),
  'worktrees:has-changes': (root: unknown, path: unknown) => (isLocalPath(root) && isLocalPath(path) ? worktreeHasChanges(root, path) : false),
  'worktrees:create': async (folder: unknown, options: unknown, bases: unknown) => {
    if (!isLocalPath(folder)) return { ok: false, error: 'No folder' }
    return untilHeard(createWorktree(folder, worktreeOptionsFrom(options), baseOf(bases)).then(marked))
  },
  /** One on a pull request's branch, fetched by the git there with its own sign-in. */
  'worktrees:create-for-pull-request': async (folder: unknown, options: unknown, pr: PullRequestThere) =>
    (isLocalPath(folder) ? untilHeard(createWorktreeForPullRequest(folder, { ...pr, title: '', state: 'open', url: '' }, worktreeOptionsFrom(options)).then(marked)) : { ok: false, error: 'No folder' }),
  /** What a repository there has of the one a conversation comes from, and the worktree it goes on in (see moveTarget.ts). */
  'worktrees:move-look': (folder: unknown, from: Parameters<typeof lookAtTarget>[1]) => (isLocalPath(folder) ? lookAtTarget(folder, from) : null),
  'worktrees:move-in': async (folder: unknown, given: MoveIn) => (isLocalPath(folder) ? untilHeard(moveIn(folder, given, marked), (made) => takeBackMove(made, given)) : { ok: false, error: 'No folder' }),
  /** Takes back one the conversation does not go on in after all, when it is still that one. Whether it is gone. */
  'worktrees:move-take-back': async (tree: MarkedTree, given: Pick<MoveIn, 'branch' | 'commit'>): Promise<boolean> => {
    if (!onItsDisks(tree) || (await markedWorktree(tree.root, tree.path, tree.mark)) !== 'there') return false
    await takeBackMove(tree, given)
    return !existsSync(tree.path)
  },
  /** The app has heard of one that was just made for it. */
  'worktrees:claim': (_folder: unknown, mark: unknown) => claimWorktree(mark),
  /** Takes back what was sent for a move that failed. */
  'worktrees:move-forget': (_folder: unknown, paths: unknown) => forgetSent(Array.isArray(paths) ? paths : []),
  /** What a conversation there would come back with (see moveOut.ts), and how long it is. */
  'worktrees:move-source': async (folder: unknown, conversation: unknown, carried: unknown, codex: unknown): Promise<SourceThere | null> => {
    if (!isLocalPath(folder) || !isValidVendorSessionId(conversation)) return null
    const look = await lookAtSource(folder)
    if (codex !== true) return { look, recordBytes: recordBytes(conversation, typeof carried === 'string' ? carried : undefined), entered: await claudeInOwnWorktree(conversation) }
    const over = await readCodexHandOver(conversation)
    return { look, recordBytes: over && handOverBytes(over), entered: false, ...(over?.compacted ? { compacted: over.cut ? 'cut' : 'whole' } : {}) }
  },
  'worktrees:move-sends': (folder: unknown, asked: SendsAsked) => (isLocalPath(folder) && isLocalPath(asked?.top) && Array.isArray(asked.tips) ? sendsOut(asked) : null),
  'worktrees:move-pack': (folder: unknown, asked: PackAsked) => {
    if (!isLocalPath(folder) || !isValidVendorSessionId(asked?.conversation) || !Array.isArray(asked.known)) throw new Error('No folder')
    return packOut(folder, asked)
  },
  'worktrees:move-read': (_folder: unknown, id: string, name: OutName, at: number) => readOut(id, name, at),
  'worktrees:move-done': (_folder: unknown, id: string) => forgetOut(id),
  /** Of these folders, those that are not there. */
  'worktrees:missing': (...folders: unknown[]) => missingFolders(folders.filter(isLocalPath)),
  /** Makes one again where it was, on its branch (see makeWorktreeAgain). `own`: one the app made, marked anew. */
  'worktrees:again': async (root: unknown, path: unknown, branch: unknown, own: unknown): Promise<MakeWorktreeAgainResult & { mark?: string }> => {
    if (!isLocalPath(root) || !isLocalPath(path) || typeof branch !== 'string') return { ok: false, error: 'Not a worktree.' }
    const again = await makeWorktreeAgain(root, path, branch)
    if (!again.ok || own !== true) return again
    const mark = await markWorktree(path)
    // Its branch was there before.
    const takeBack = () => removeWorktree(root, path, branch, { discardChanges: true, keepBranch: true })
    if (mark) {
      void awaitClaim(mark, path, takeBack)
      return { ...again, mark }
    }
    // As one just made that cannot be marked.
    await takeBack()
    return { ok: false, error: 'The worktree could not be written to.' }
  },
  'worktrees:state': async (tree: MarkedTree, used: unknown[] = []): Promise<WorktreeState> => {
    const { root, path, branch, mark } = tree
    const none: WorktreeState = { changes: [], ignored: [], unmerged: null }
    if (!onItsDisks(tree)) return { ...none, kept: 'other' }
    if (!existsSync(root)) return { ...none, repositoryGone: { folderLeft: existsSync(path) } }
    const found = await markedWorktree(root, path, mark)
    if (found === 'other') return { ...none, kept: 'other' }
    if (found === 'gone') return none
    const kept = await workedIn(path, used)
    return kept ? { ...none, kept } : worktreeState(root, path, branch)
  },
  'worktrees:links': async (tree: MarkedTree) => (onItsDisks(tree) && (await markedWorktree(tree.root, tree.path, tree.mark)) === 'there' ? worktreeLinks(tree.path) : []),
  /** Its name on GitHub, which is all that gh here is told of it (see farRepositories.ts). */
  'worktrees:github': (root: unknown) => (isLocalPath(root) ? githubNameAt(root) : null),
  /** Whether a pull request's head is work of that machine (see headOfOurs); null when that cannot be told. */
  'worktrees:head-of-ours': async (root: unknown, head: unknown) =>
    (isLocalPath(root) && typeof head === 'string' ? ((await headOfOurs((args) => git(root, args, 10_000, undefined, { optional: true }), head)) ?? null) : null),
  /** The text the app reads its commands for worktrees from (see repoSetup.ts). */
  'worktrees:repo-file': (root: unknown) => (isLocalPath(root) ? readRepoFile(root) : null),
  /** Runs a project's command in a worktree about to be deleted, in that machine's own shell for commands. */
  'worktrees:archive': (tree: MarkedTree, command: string, timeoutMs: number): Promise<ArchiveEnd> => archiving.run(tree.mark, async () => {
    const { root, path, mark } = tree
    // There is nothing left to run it for.
    if (!onItsDisks(tree) || (await markedWorktree(root, path, mark)) !== 'there' || !existsSync(path)) return { ok: true }
    return () => runArchive(command, { cwd: path, env: { ...process.env, OYAKATA_ROOT_PATH: normalize(root), OYAKATA_WORKTREE_PATH: normalize(path), OYAKATA_WORKTREE_NAME: basename(path) }, timeoutMs })
  }),
  'worktrees:archive-stop': ({ mark }: MarkedTree) => archiving.stop(mark),
  /** Whether an archived session's worktree can go (see checkArchivedWorktree); null when it is gone already. */
  'worktrees:archived': async (tree: MarkedTree, used: unknown[]): Promise<{ head: string } | { reason: CleanupKeptReason } | null> => {
    if (onItsDisks(tree) && (await markedWorktree(tree.root, tree.path, tree.mark)) === 'gone') return null
    const at = await archivedAt(tree, used)
    return at ? checkArchivedWorktree(at) : { reason: 'other' }
  },
  /** Takes it away, when it is still as it was at `head`. `merged`: its pull request was merged with that commit. */
  'worktrees:archived-clean': async (tree: MarkedTree, used: unknown[], head: string, merged: boolean): Promise<{ removed: boolean; branchDeleted: boolean }> => {
    const at = await archivedAt(tree, used)
    if (!at) return { removed: false, branchDeleted: false }
    return cleanArchivedWorktree(at, head, async () => (await archivedAt(tree, used)) !== null, async () => (merged && !tree.keepBranch ? [head] : []))
  },
  'worktrees:remove': async (tree: MarkedTree, options: { discardChanges: boolean; dropBranch: boolean }, used: unknown[] = []): Promise<RemoveWorktreeResult> => {
    const { root, path, branch, mark, keepBranch } = tree
    if (!onItsDisks(tree)) return { ok: false, reason: 'error', error: 'What is there now is not the worktree Oyakata made.' }
    if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
    const found = await markedWorktree(root, path, mark)
    if (found === 'other') return { ok: false, reason: 'error', error: 'What is there now is not the worktree Oyakata made.' }
    // Nothing of it is left but its branch, which may be another's by now.
    if (found === 'gone') return { ok: true, branch: 'kept' }
    // One may have come since its state was told.
    if (await workedIn(path, used)) return { ok: false, reason: 'used' }
    return removeWorktree(root, path, branch, { discardChanges: options.discardChanges, dropBranch: options.dropBranch, keepBranch: keepBranch === true })
  },
}
