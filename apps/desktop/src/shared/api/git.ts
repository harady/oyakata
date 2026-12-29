// The part of the bridge (see ../api.ts) that is about repositories, their branches and changes.

import type { BranchChanges, ChangeGroup, PullRequest } from '@oyakata/core'
import type { ChangePatch, UpdateBranchResult } from '../api'
import type { Unkept } from '../filesBefore'

/**
 * What a folder has checked out: a branch, or no branch (a detached HEAD) at a commit, with
 * a branch that points at it when there is one (`origin/main`).
 */
export type GitHead = { branch: string } | { detached: true; commit: string; at: string | null }

/** `marks`: it clashed and still has conflict markers, so it was not staged. */
export type StageChangeResult = 'ok' | 'filtered' | 'failed' | 'marks'

export type StageHunkResult = Exclude<StageChangeResult, 'marks'> | 'stale' | 'too-large'

export interface ChangeContextRequest {
  revision: string
  row: number
  shown: number
}

/** Where the committed list and its file diffs are read from. A string is a local branch name. */
export type ChangesComparison = string | { commit: string; since?: true }

export interface ComparisonCommit {
  id: string
  subject: string
}

/** What changed inside a submodule, between the commit it was at and what is compared with it. */
export interface SubmoduleChanges {
  files: import('@oyakata/core').BranchFile[]
  /** The commit it was at; absent for one just added. */
  before?: string
  after?: string
  /** More new files than are listed. */
  more?: true
}

export interface ImageChange {
  /** null for an absent side; 'unavailable' for a side too large or unreadable. */
  before: string | null
  after: string | null
}

export type ConflictVersion = { text: string } | 'absent' | 'unavailable'

export interface ChangeConflict {
  base: ConflictVersion
  current: ConflictVersion
  incoming: ConflictVersion
}

/** A file Git still calls unmerged, as it is staged (`folder`, `file`), and what its sides are. */
export interface FileConflict {
  folder: string
  file: string
  /** What "HEAD" stands for in its markers: the branch here or, in a rebase, the one the commits are put on. */
  head: string | null
  /** In a rebase, the branch whose commits come in. */
  own: string | null
}

/** The places left to choose in, in a file that clashed: how many, and the line of the first. */
export interface ConflictPlaces { path: string; count: number; line: number }

/** Offered only inside the corresponding dialog. The revision binds the exact tips under review. */
export type HistoryChange =
  | { kind: 'amend'; revision: string; head: string; author: string; subject: string }
  | { kind: 'lease'; revision: string; head: string; expected: string; replaced: number }

/** The last commit, while it can be undone: made here and not on a remote. `revision` binds the exact commit under review. */
export interface UndoCommit { revision: string; head: string; subject: string; message: string }

/** Every change of a checkout, for the person to look through before all of it is staged and committed. */
export interface CommitEverything {
  /** Binds the files listed and what is in them. */
  revision: string
  /** `isNew`: git does not have it yet. */
  files: { path: string; oldPath?: string; isNew?: true }[]
  /** Submodules with changes not committed in them, which no commit here takes in: also of one listed for its newer commit. */
  submodules?: string[]
}

/** The email a commit made now would have, and the one of the person's latest commit in the repository. */
export interface CommitEmail {
  email: string
  usual: string
}

export interface ChangesPublishState {
  branch: string
  revision: string
  staged: string[]
  commitRevision?: string
  /** With nothing staged, in the commit dialog: all that a commit of every change would take in. */
  everything?: CommitEverything
  /** In the commit dialog, why that is not offered: a clash is not resolved, not every file can be shown, or only submodules have changes, inside them. */
  notEverything?: 'conflict' | 'unlisted' | 'submodules'
  /** In the push dialog: submodules at a commit that, as far as is known here, is on no remote of theirs. */
  submodulesToPush?: string[]
  history?: HistoryChange
  /** In the commit dialog: the last commit could be amended, but this may be the default branch of origin, which is not recorded here. */
  defaultUnknown?: true
  /** In the commit dialog. */
  undo?: UndoCommit
  noRemotes: boolean
  origin?: string
  github?: string
  /** There is no remote, or origin is surely not on GitHub: no pull request can be made. An older host on another machine does not tell. */
  notOnGitHub?: true
  /** Anything uncommitted, staged or not, untracked files included. */
  dirty: boolean
  /** Commits on this branch that origin does not have, and commits origin has that it does not. */
  ahead: number
  behind: number
  /** The branch is the one origin takes new work on (its default branch). */
  isDefault: boolean
}

/** `repository`: where it is made (`owner/name`), as the person is shown it: it is made in no other. */
/** `branch` and its commit `head`: what it is made of, as shown to the person. */
/** `draft`: made as a draft on GitHub, not ready for review. */
export interface PullRequestDraft { login: string; base: string; repository: string; branch: string; head: string; title: string; body: string; draft?: boolean }

export interface RepositoryDraft { login: string; name: string; private: boolean }

export type RepositoryDraftResult = { ok: true; draft: RepositoryDraft } | { ok: false; error: string }

/** A drafted commit message (`message`) or pull request text (`title`, `body`), for the person to edit. */
export type ChangesTextDraftResult = { ok: true; message?: string; title?: string; body?: string } | { ok: false; error: string }

export type PullRequestDraftResult = { ok: true; draft: PullRequestDraft } | { ok: false; error: string; why?: PullRequestNotMade['why'] }

/** A page to show (closed with closeHtmlPreview), null where the file does not exist, or 'unavailable'. */
export type ChangePreviewSide = { token: string; url: string } | null | 'unavailable'

export interface ChangePreviews { revision: string; before: ChangePreviewSide; after: ChangePreviewSide }

/** `inUse`: held by another worktree of the repository. `remote`: only a remote has it yet. */
export interface CheckoutBranches { current: string | undefined; local: string[]; remote: string[]; inUse: string[] }

/** A refused switch can be retried with a local commit of exactly the changes shown. */
export interface BlockedSwitch {
  branch: string
  everything?: CommitEverything
  partial?: boolean
}

/** Nothing was done yet: the person is asked first whether they trust the folder `trust`. */
export type NeedsTrust = { ok: false; error: string; trust: string }

export interface SwitchCommit { revision: string; message: string }
/** `detail` is what git said. The error `agents-at-work` asks for a confirmation. `committed`: the work was committed, whatever came next. */
export type SwitchBranchResult = { ok: true } | { ok: false; error: string; detail?: string; blocked?: BlockedSwitch; committed?: true; trust?: string }

/** `detail` is Git's own lines about a failure, shown under the app's sentence. */
/** `pullRequest`: the one made, to show in the app. */
/** `said`: Git's own line that says why, shown before `error` (a commit it could not sign). */
export type PublishResult = { ok: true; url?: string; pullRequest?: PullRequest } | { ok: false; error: string; said?: string; detail?: string; repositoryCreated?: true | 'unknown'; trust?: string }
/** Of a push or a pull. `why`: what stopped it, where it is known: origin has commits that are not here, or it was cut off part way. */
export type PushResult = PublishResult & { why?: 'diverged' | 'stopped'; canMerge?: true }

/** Why a pull request was not made, where more is known than the sentence says. `open`: the branch has this one already, as GitHub gave it. `unknown`: it may have been made. */
export interface PullRequestNotMade { why?: 'account' | 'base' | 'open' | 'unknown' | 'unpushed' | 'default-branch'; open?: { title?: unknown; html_url?: unknown; draft?: unknown } }
export type PullRequestMade = PublishResult & PullRequestNotMade

/** What came of staging or discarding many files: how many were done, and the paths left as they were (`filtered`: for their Git filter). */
export interface AtOnceResult {
  done: number
  failed: string[]
  filtered: string[]
}

export type OperationResult = 'ok' | 'failed' | 'filtered' | 'stale'
/** `marks`: these files are staged with conflict markers left in them, so it was not carried on. `trust`: as in NeedsTrust. */
export type ContinueResult = OperationResult | { marks: string[] } | { trust: string }

export interface GitOperation { kind: 'merge' | 'rebase'; token: string; conflicts: string[] }

/** What the window can ask for and is told of repositories, their branches and changes. */
export interface GitApi {
  /** Clones a Git address (https or ssh) into a new folder in `parent`: the folder, or git's own words when it cannot. */
  cloneRepository(address: string, parent: string): Promise<{ ok: true; folder: string } | { ok: false; error: string; cancelled?: boolean }>
  /** Stops the clone this window is making, and takes away the folder it made. */
  cancelClone(): Promise<void>
  /** Where the clone is, as git says it. */
  onCloneProgress(listener: (progress: { step: string; percent: number | null }) => void): () => void
  /** The main folder of the git repository a folder is in, or null when it is in none. */
  repositoryRoot(folder: string): Promise<string | null>
  /** The setup command in the repository's oyakata.yaml, and whether it was allowed as it is; null when none. */
  repoSetup(root: string): Promise<{ command: string; hash: string; allowed: boolean } | null>
  allowRepoSetup(root: string, hash: string): Promise<boolean>
  gitMissing(): Promise<boolean>
  /** What a folder has checked out now (see GitHead), or null outside git. */
  gitHead(folder: string): Promise<GitHead | null>
  /** The repositories in each of these folders that is in none itself, by the folder. */
  repositoriesInside(folders: string[]): Promise<Record<string, string[]>>
  /** Told when folders on another machine should be looked at again: it was connected, or cut off. */
  onFoldersElsewhere(listener: () => void): () => void
  /** Working changes and commits since the usual base, or just the chosen committed comparison. */
  branchChanges(folder: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison): Promise<BranchChanges>
  /** Local branches of the session's repository available for comparison. */
  comparisonBranches(folder: string): Promise<string[]>
  /** The branches the session's checkout can be switched to. */
  checkoutBranches(folder: string): Promise<CheckoutBranches | null>
  /** Switches the checkout to a branch, or creates it; `working` are the folders of agents at work. */
  switchBranch(folder: string, name: string, create: boolean, working: readonly string[], confirmed: boolean, commit?: SwitchCommit): Promise<SwitchBranchResult>
  /** The recent commits reachable from the checked-out commit. */
  comparisonCommits(folder: string): Promise<ComparisonCommit[]>
  /** Set when a commit in the checkout would have an email the person has not committed with there yet (see main/commitEmail.ts). */
  commitEmail(folder: string): Promise<CommitEmail | null>
  /** The branch, staged files and origin of a checkout, with the revisions its actions must match. */
  changesPublishState(folder: string, dialog?: 'commit' | 'push'): Promise<ChangesPublishState | null>
  confirmHistoryChange(folder: string, change: HistoryChange, message: string): Promise<PublishResult>
  /** Takes the last commit back, only while it is the one `revision` was given for (see UndoCommit). Its changes stay, staged. */
  undoLastCommit(folder: string, revision: string): Promise<PublishResult>
  previewChangesRepository(folder: string, revision: string): Promise<RepositoryDraftResult>
  publishChangesRepository(folder: string, revision: string, draft: RepositoryDraft): Promise<PublishResult>
  /** `owner/name` of the folder's origin when it is on GitHub, whatever is checked out. */
  githubRepositoryOf(folder: string): Promise<string | null>
  /** Commit only what is staged, if the checkout still matches the reviewed revision. */
  commitStagedChanges(folder: string, revision: string, message: string): Promise<PublishResult>
  /** Stages every change and commits it, only while they are the ones `revision` was given for (see CommitEverything). */
  commitAllChanges(folder: string, revision: string, message: string): Promise<PublishResult>
  /** Push the checked-out branch to origin, if the checkout still matches the confirmed revision. */
  pushChangesBranch(folder: string, revision: string): Promise<PushResult>
  /** Stops the push under way in a folder, with the hooks it runs. False when none runs there. */
  stopChangesPush(folder: string): Promise<boolean>
  /** How long the push under way in a folder has run, and the last line it or its hooks wrote; null when none runs. */
  changesPushProgress(folder: string): Promise<{ seconds: number; last: string; keyWindow?: true } | null>
  /** Bring origin's new commits on the checked-out branch in by a fast-forward only, if the checkout still matches the confirmed revision. */
  pullChangesBranch(folder: string, revision: string): Promise<PushResult>
  mergeChangesBranch(folder: string, revision: string): Promise<UpdateBranchResult>
  /** The account, base and default title a new pull request would use. */
  previewChangesPullRequest(folder: string, revision: string): Promise<PullRequestDraftResult>
  /** Create the pull request shown in the draft, for the pushed branch. */
  publishChangesPullRequest(folder: string, revision: string, draft: PullRequestDraft): Promise<PublishResult>
  /** Ask the session's agent (Claude Code) to draft a commit message or a pull request's text from the changes. */
  draftChangesText(folder: string, revision: string, kind: 'commit' | 'pr', sessionId: string, base?: string): Promise<ChangesTextDraftResult>
  /** Discard a file's uncommitted changes. A new file goes to the trash; on another machine it is deleted for good.
   * `stamp`: that of the file as the person was asked (see changeStamps); 'stale' once it was saved again.
   * On this computer what an edited file holds is kept first (see filesBefore.ts); 'unkept' when it could not be, `unkeptToo` to go on all the same. */
  discardChangeFile(folder: string, path: string, untracked: boolean, stamp: string, unkeptToo?: boolean): Promise<OperationResult | Unkept>
  /** Which writing of each file is there now, asked for before the person is asked whether to discard them. */
  changeStamps(folder: string, paths: string[]): Promise<string[]>
  /** The same for the files shown, at once. */
  discardChangeFiles(folder: string, files: { path: string; untracked?: true; stamp: string }[], unkeptToo?: boolean): Promise<AtOnceResult | Unkept | 'failed'>
  /** Stage the files shown, or take them out of what is staged, at once. */
  stageChangeFiles(folder: string, stage: boolean, files: { path: string; oldPath?: string }[]): Promise<AtOnceResult | 'failed'>
  gitOperation(folder: string): Promise<GitOperation | null>
  continueGitOperation(folder: string, kind: GitOperation['kind'], token: string, withMarks?: boolean): Promise<ContinueResult>
  abortGitOperation(folder: string, kind: GitOperation['kind'], token: string): Promise<OperationResult>
  stageChangeFile(folder: string, stage: boolean, path: string, oldPath?: string, withMarks?: boolean): Promise<StageChangeResult>
  /** Stage one unstaged hunk, or unstage one staged hunk from the displayed revision. */
  stageDiffHunk(folder: string, scope: 'staged' | 'unstaged', path: string, revision: string, hunk: number): Promise<StageHunkResult>
  /** Take one unstaged hunk of the displayed revision out of the file; what is staged stays. */
  discardDiffHunk(folder: string, path: string, revision: string, hunk: number, unkeptToo?: boolean): Promise<StageHunkResult | Unkept>
  /** The pages before and after a changed HTML file, or 'unchanged' when they are still `known`. */
  openChangePreviews(folder: string, group: ChangeGroup, path: string, oldPath: string | undefined, scope: import('@oyakata/core').UncommittedScope | undefined,
    comparison: ChangesComparison | undefined, known: string | undefined): Promise<ChangePreviews | 'unchanged' | null>
  /** Resolve a diff path to a file that still exists in this session's working folder. */
  changeFilePath(folder: string, path: string): Promise<string | null>
  /** The files changed inside a submodule; null when they cannot be read. `oldPath`: where the submodule was, if it moved. */
  submoduleChanges(folder: string, group: ChangeGroup, path: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison, oldPath?: string): Promise<SubmoduleChanges | null>
  /** The lines changed in one of them; null when it cannot be shown line by line. */
  submoduleDiff(folder: string, group: ChangeGroup, path: string, file: string, oldFile?: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison, oldPath?: string): Promise<import('@oyakata/core').RecordedPatch | null>
  /** The two image versions for one file in this changes view. */
  changeImages(folder: string, group: ChangeGroup, path: string, oldPath?: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison): Promise<ImageChange | null>
  changeConflict(folder: string, path: string): Promise<ChangeConflict | null>
  conflictPlaces(folder: string, path: string): Promise<ConflictPlaces | null>
  /** One file's change in one of those groups, as lines; null when it cannot be shown line by line. */
  changeDiff(folder: string, group: ChangeGroup, path: string, oldPath?: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison, context?: ChangeContextRequest): Promise<ChangePatch | null>
}
