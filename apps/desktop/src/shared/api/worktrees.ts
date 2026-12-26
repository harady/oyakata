// The part of the bridge (see ../api.ts) that is about worktrees and where a session works.

import type { FolderLink, Machine, OtherWorktree, PullRequestToWorkOn, SessionWorktree, VendorAccount, VendorId } from '@oyakata/core'
import type { RepositoryToAgree } from './pullRequests'

/** A repository's worktrees other than its main folder, each with its branch ('' on none). */
export interface WorktreeList {
  /** The repository's main folder. */
  root: string
  /** What the main folder has checked out, when that is a branch. */
  rootBranch?: string
  /** `name`: what one the app made side by side is called (its folder is called as its repository is). */
  worktrees: { path: string; branch: string; name?: string }[]
}

/** The branches a new worktree may start from, newest first, and the one it starts from unless another is picked. */
export interface StartingPoints {
  root: string
  default: string | null
  branches: string[]
  /** Those checked out in a worktree, the repository's main folder too. */
  inUse: string[]
}

export interface WorkLocation {
  path: string
  cwd: string
  branch: string | null
  /** Null for a folder outside git, and for one with no commit yet. */
  commit: string | null
  dirty: boolean
}

export interface WorkLocationPlan {
  root: string
  from: WorkLocation
  to: WorkLocation
  blocked: 'changes' | 'different-commit' | MoveProblem | null
  /** Set when the destination is another project: other files, so nothing about them is compared. */
  elsewhere?: true
  /** The destination, when the session's agent may not start there until the person says they trust it. */
  trust?: string
  /** Set when the destination is a new worktree of the repository it is in: with the changes not committed, or only the conversation. */
  newWorktree?: NewWorktreeWith
  /** What a new worktree gets of the changes not committed, and what it does not. */
  copies?: Pick<MoveSends, 'changed' | 'deleted' | 'stays'>
  /** Set when it goes to another machine or comes back from one: a worktree made in the destination, and what is sent for it. */
  sends?: MoveSends
  /** The account it goes on with once it comes back from another machine, by name: null is the default one. Unset where the agent has only that. */
  account?: string | null
  revision: string
}

/** What goes to a new worktree with a conversation: the changes not committed (they stay in the folder it leaves too), or nothing else. */
export type NewWorktreeWith = 'changes' | 'conversation'

/** What goes to another machine with a conversation, or comes back with it, to be read before it does. */
export interface MoveSends {
  /** The machine, as machineKey (core) names it. */
  machine: string
  /** It comes back from that machine, to a worktree here. */
  back?: true
  recordBytes: number
  /** Of a Codex conversation that was compacted: from before that only the messages go, all of them or (`cut`) the latest. */
  compacted?: 'whole' | 'cut'
  commits: { count: number; subjects: string[] }
  /** Files with changes not committed. */
  changed: string[]
  /** Those of them that go as deleted: nothing of what may be under the name here is sent. */
  deleted: string[]
  /** Files and folders that stay here: git ignores them, or they are repositories of their own. */
  stays: string[]
}

/** The conversation a chat goes on in between two machines, and, of Claude Code, the file it is in (see Session.carried in core). */
export interface GoesOn {
  vendorSessionId: string
  carried?: string
  /** Its account from now on, where that changes: undefined is the usual one. */
  account?: VendorAccount | undefined
}

/** Why a conversation cannot go on on another machine (see main/moveSource.ts). */
export type MoveProblem =
  | 'no-repository' | 'not-trusted' | 'no-commits' | 'under-way' | 'submodule' | 'lfs' | 'large'
  | 'apart' | 'no-repository-there' | 'other-repository' | 'ahead' | 'no-agent' | 'old-agent' | 'signed-out' | 'no-record'

/** `restart`: its agent was stopped for the move, and the page starts it again where the session is now. */
/** `cwd`: the folder it is in now. `goesOn`: what it is started again from; the page may not have the change to the session yet. `stays`: the checkout on another machine it came back from, and `left`: the folder here it once left for it, while that is there. `left` of one that failed: a worktree made for it that it does not go on in. `made`: the new worktree it is in now, in the repository it was in; `left` is then the folder with the changes it had. */
export type WorkLocationResult = { ok: true; cwd: string; goesOn?: GoesOn; stays?: string; left?: string; made?: { tree: SessionWorktree; emptySubmodules?: EmptySubmodule[] }; restart?: true } | { ok: false; error: string; left?: string; restart?: true }

/** A submodule left empty in a new worktree: its folder from the worktree's on, and why (git's words). */
export interface EmptySubmodule {
  path: string
  reason: string
}

export type MakeWorktreeAgainResult = { ok: true; emptySubmodules?: EmptySubmodule[] } | { ok: false; error: string }

/** A worktree made for a new session: where it is, its branch, and the folder the session runs in. */
export type CreateWorktreeResult =
  /** `olderBase`: that remote branch could not be fetched, and the copy fetched earlier was used. */
  /** `name`: made side by side with `others`, each folder called as its repository is, in a folder of the name. */
  /** `untrusted`: the other folders' repositories that got none, as the person did not say they trust them. */
  /** `openedAt`, `links`: the folders it was asked for by, where a link leads there (see SessionWorktree). */
  | { ok: true; root: string; path: string; branch: string; cwd: string; copied: string[]; keepsBranch?: true; olderBase?: string; emptySubmodules?: EmptySubmodule[]; others?: OtherWorktree[]; name?: string; untrusted?: string[]; openedAt?: string; links?: FolderLink[] }
  /** `trust`: the repository the person has to say they trust before one is made in it. */
  /** `trustPullRequest`: the same of a pull request from a fork: trust in the repository says nothing of what is on its branch. `changed`: it has another commit than the one just trusted. */
  /** `agree`: on another machine, what the person has to agree to before that machine is told of the pull request. */
  | { ok: false; error: string; trust?: string; trustPullRequest?: { number: number; title: string; url: string; author?: string; head?: string; changed?: true }; agree?: RepositoryToAgree }

/**
 * What removing a session's worktree would lose, to ask about first: files with changes not
 * committed, files and folders git ignores that hold something the main folder does not (a changed `.env`), and
 * whether its branch has commits that are in no other branch.
 */
export interface WorktreeState {
  changes: string[]
  ignored: string[]
  /** Its submodules with commits or stashes that are on no remote: they go with the worktree. */
  submodules?: string[]
  /** It is on no branch, with commits that are on none: they go with the worktree. The latest of them. */
  detached?: string
  /** Null when it could not be found out. */
  unmerged: boolean | null
  /** Its changes could not be read, so the empty lists say nothing. */
  unread?: true
  /** Its repository is not there, so git can delete nothing of it; and whether its own folder still is. */
  repositoryGone?: { folderLeft: boolean }
  /**
   * On another machine, and kept whatever is asked: that machine is not connected, what is there now
   * is not the one the app made, or another session works in it (`unsure`: that cannot be told).
   */
  kept?: 'apart' | 'other' | 'used' | 'unsure'
}

export interface ArchivedWorktreeCandidate {
  id: string
  title: string
  branch: string
  path: string
  head: string
  /** Its pull request was merged with this very commit: the local branch goes with the worktree. */
  dropsBranch?: boolean
}

/** An archived worktree that is old enough to clean up but is kept, and what keeps it. */
export interface KeptArchivedWorktree {
  id: string
  title: string
  branch: string
  path: string
  reason: 'changes' | 'unpushed' | 'moved' | 'other'
}

/** A machine that is not connected, and how many archived worktrees there are old enough to clean up. */
export interface ArchivedWorktreesApart {
  machine: Machine
  count: number
}

/** One worktree a manual cleanup removed, or tried to and kept. */
export interface WorktreeCleanupRecord {
  at: number
  title: string
  branch: string
  removed: boolean
  /** The local branch was deleted too (its pull request was merged). */
  branchDeleted?: boolean
}

/**
 * A session's worktree taken away: its branch deleted, kept (it has commits merged nowhere),
 * or gone already. Not done when the worktree has changes not committed, unless asked, nor when a
 * link in it to a folder elsewhere (`error`: its path) cannot be taken away: what is there would go too; nor one on another machine that another session
 * works in, or may (`used`).
 */
export type RemoveWorktreeResult =
  | { ok: true; branch: 'deleted' | 'kept-unmerged' | 'gone' | 'kept' }
  | { ok: false; reason: 'changes' | 'error' | 'link' | 'used'; error?: string }

/** The command to run before a session's worktree is deleted. `ask`: it is the repository's own, and was not allowed as it is. */
export interface ArchiveCommand {
  command: string
  ask: boolean
}

/** How it ended: only after `ok` is the worktree deleted. `changed`: it is not the one shown any more, and nothing ran. */
export type ArchiveCommandResult =
  | { ok: true }
  | { ok: false; why: 'failed' | 'timeout' | 'stopped' | 'changed'; code?: number; output: string }

/**
 * A folder's real place, or why there is none: it is not there, it was not looked up (on another
 * machine or computer), or its disk did not answer in time or failed.
 */
export type PlaceTold = { place: string } | { why: 'gone' | 'elsewhere' | 'unanswered' }

/** What the window can ask for and is told of worktrees and where a session works. */
export interface WorktreesApi {
  /** Stops the worktree's processes only if all its sessions are idle and off-screen. */
  sleepWorktree(sessionId: string, path: string): Promise<string[]>
  onWorktreeSlept(listener: (sessionIds: string[]) => void): () => void
  /** The worktrees of the repository a folder is in (but its main folder), or null outside git. This one and the next two fail for a folder on another machine that is not connected. */
  listWorktrees(folder: string): Promise<WorktreeList | null>
  /** The folder the person is asked to trust before an agent's terminal starts in `folder` (or a new worktree of it), if any. */
  terminalTrust(vendor: VendorId, folder: string, worktree: boolean): Promise<string | null>
  /** The real place of each folder, with links followed; null where it cannot be told (gone, on another machine, or slow to answer). */
  realPlaces(folders: string[]): Promise<(string | null)[]>
  /** The same, telling apart why a folder has none. */
  tellPlaces(folders: string[]): Promise<PlaceTold[]>
  /** The worktree a folder is in, when it is one of a repository's other worktrees; else null. */
  worktreeOf(folder: string): Promise<SessionWorktree | null>
  /** `takes`: to a new worktree of the repository of `target`, the session's own folder. */
  workLocationPlan(sessionId: string, target: string, takes?: NewWorktreeWith): Promise<WorkLocationPlan | null>
  /** `trusted`: the plan's `trust`, once the person said they trust it. */
  changeWorkLocation(sessionId: string, target: string, revision: string, trusted?: string, takes?: NewWorktreeWith): Promise<WorkLocationResult>
  /** Makes a worktree for a new session started in a folder of a repository. */
  /** `options`: where it goes and what its branch starts with (the settings). */
  /** Makes a worktree of the folder's repository; `others`: folders whose repositories get one of the same name too (all of them, or none). */
  /**
   * Where the worktrees of a session in `folder` and of the project's `others` go side by side
   * (`base`; null when they cannot), and which of `others` `../` from them does not reach.
   * `untrusted`: the repositories that get none, as they are not trusted yet.
   */
  worktreesTogether(folder: string, others: string[]): Promise<{ base: string | null; apart: string[]; noTree: string[]; untrusted: string[] }>
  /** `trusted`: the repository the person just said they trust. `ownOnly`: none is made for `others`, only which of them lead into the repository is told. */
  createWorktree(folder: string, options?: { trusted?: string; agreed?: string; trustedPullRequest?: { url: string; head?: string }; folder?: string; branchPrefix?: string; name?: string; from?: string; commit?: string; branch?: string; pullRequest?: string; others?: string[]; ownOnly?: boolean }): Promise<CreateWorktreeResult>
  worktreeStartingPoints(folder: string): Promise<StartingPoints | null>
  /** A GitHub pull request named by its number or its page, in the repository of a folder, as GitHub has it (through gh). */
  worktreePullRequest(folder: string, text: string): Promise<{ ok: true; pullRequest: PullRequestToWorkOn } | { ok: false; error: string }>
  /** Takes a session's worktree away, with its branch (see RemoveWorktreeResult). */
  /** What removing a session's worktree would lose (see WorktreeState). */
  /** `used`, here and in removeWorktree: the folders of the other sessions, which another machine holds its worktree against. */
  worktreeState(root: string, path: string, branch: string, used?: string[]): Promise<WorktreeState>
  /** The links in a session's worktree to folders outside it: removing it deletes them, not what they lead to. */
  worktreeLinks(root: string, path: string, branch: string): Promise<string[]>
  /** Whether it was removed; `apart` when its machine is not connected, or was cut off before it answered. */
  cleanArchivedWorktree(id: string, head: string, days?: number): Promise<boolean | 'apart'>
  /** The worktrees ready to clean up, those kept with the reason, and what earlier cleanups did. */
  archivedWorktreeReport(days?: number): Promise<{ ready: ArchivedWorktreeCandidate[]; kept: KeptArchivedWorktree[]; apart: ArchivedWorktreesApart[]; records: WorktreeCleanupRecord[] }>
  worktreeHasChanges(root: string, path: string): Promise<boolean>
  /** A session's worktree taken away outside the app, made again where it was, on its branch (when that is still there). */
  makeWorktreeAgain(root: string, path: string, branch: string): Promise<MakeWorktreeAgainResult>
  /** The command to run before a session's worktree is deleted; null when there is none, or the worktree stays. */
  archiveCommand(sessionId: string): Promise<ArchiveCommand | null>
  /** Runs it, if it is still `shown`; that also allows a repository's own as it is. */
  runArchiveCommand(sessionId: string, shown: string): Promise<ArchiveCommandResult>
  stopArchiveCommand(sessionId: string): Promise<void>
  removeWorktree(root: string, path: string, branch: string, options?: { discardChanges?: boolean; dropBranch?: boolean; used?: string[] }): Promise<RemoveWorktreeResult>
}
