// The part of the bridge (see ../api.ts) that is about pull requests and issues on GitHub.

import type { BranchFile, SuggestionRange, GitHubBudgetRow, GithubReference, LinkedPullRequest, ListedPullRequest, MergeMethod, ProjectPullRequest, PullRequest, PullRequestActivity, PullRequestCheck, PullRequestCommit, PullRequestFile, PullRequestToMerge, ReviewToSubmit } from '@oyakata/core'
import type { GITHUB_REACTIONS } from '../api'

/** The open pull requests of every repository sessions work in. `unread`: what could not be read; `error`: why the person's own, and those they are asked to review, could not; `cut`: there are more than these, only the last changed of each were read. `repositories`: those sessions work in that have a folder here or on a machine, to narrow the list to one. */
export interface PullRequestsOverview { list: ListedPullRequest[]; unread: string[]; repositories?: { name: string; root: string }[]; cut?: number; error?: string }

/** `detail`: Git's own words, when it could not merge for a reason other than conflicts. */
export type UpdateBranchResult = { ok: true; conflicts: number } | { ok: false; error: string; detail?: string; trust?: string }

/** `why`: it has other commits than the person saw, or it is not known whether it was done. */
export type PullRequestStateReply = { ok: true; pullRequest: PullRequest; branchIssue?: string } | { ok: false; error: string; why?: 'moved' | 'unknown' }

/** With 'files': only what changed after one commit of the pull request, up to another. */
export interface CommitsBetween { from: string; to: string }

/** A pull request's commits or files, as read for its view; `more` when there are more than were read. `head`: the commit the files' diffs are of. `rewritten`: what was asked about is no longer part of the branch, so nothing is said of what came after it. `merged`: other branches were merged in between, so changes that are not the author's may be among them; `before`: the files the pull request changed at the first commit, to tell which are. */
export type PullRequestPartsReply =
  | { ok: true; part: 'commits'; commits: PullRequestCommit[]; more: boolean }
  | { ok: true; part: 'files'; files: PullRequestFile[]; more: boolean; head?: string; rewritten?: true; merged?: true; before?: string[] }
  | { ok: false; error: string }

/** A pull request as it stands for merging, and the account the merge would be made as. */
export type PullRequestMergeView = { ok: true; merge: PullRequestToMerge; login: string; canDeleteBranch?: true; branchNotice?: { before: string; after: string } } | { ok: false; error: string }

/** An open pull request as it stands for the person's own review: its latest commit, the account it would be sent as, and whether it is that account's own. */
/** `reviewed`: the commit the person's last review is about. */
export type PullRequestReviewView = { ok: true; head: string; login: string; own: boolean; reviewed?: string } | { ok: false; error: string }

/** Whether a review was sent. `said`: GitHub's own words for a refusal; `moved`: there are commits the person has not seen. */
export type PullRequestReviewSent = { ok: true } | { ok: false; error: string; said?: string; moved?: boolean }

/** Who has been asked to review a pull request, and who else could be. */
export type PullRequestReviewers = { ok: true; requested: string[]; candidates: string[]; login: string } | { ok: false; error: string }

/** A project's open pull requests, as read for its list. */
export type ProjectPullRequestsReply = { ok: true; root: string; pulls: ProjectPullRequest[] } | { ok: false; error: string }

/** What the `#` in a message box lists: the repository's latest pull requests and issues. */
export type GithubReferencesReply = { ok: true; references: GithubReference[] } | { ok: false; error: string }

export interface GitHubIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  url: string
  updatedAt: string
}

export interface PullRequestReviewComment {
  suggestion?: SuggestionRange
  suggestionKey?: string
  suggestionProblem?: string
  id: number
  replyTo?: number
  path: string
  line?: number
  body: string
  author: string
  reactions: number
  /** GitHub's author_association of the author, and whether the author is a bot (a GitHub App). */
  association?: string
  bot?: boolean
  at?: string
  /** The last lines of the diff it was written under, each with its mark; the last is the line it is about. */
  under?: string[]
}

/**
 * One write as this account: a comment on the pull request itself, a reply under a comment on its
 * lines (`id`), or a reaction to one. `above` is the newest comment the person had been shown when
 * they first sent these words, by which one whose answer was lost is found (see commentArrived).
 */
export type ReviewCommentWrite = { login: string; url: string } & (
  { kind: 'comment'; body: string; above: number } | { kind: 'reply'; id: number; body: string; above: number } |
  { kind: 'reaction'; id: number; reaction: typeof GITHUB_REACTIONS[number] }
)

/**
 * What the person agrees to before what GitHub says of a pull request goes to an agent on another
 * machine: that machine says its folder is this repository. `before`: the one agreed to until now.
 */
export interface RepositoryToAgree { repository: string; machine: string; path: string; before?: string }

/** The message asking an agent to fix failing checks; or why there is none, or what to agree to first. */
export type FixChecksReply = { ok: true; text: string } | { ok: false; error: string; agree?: RepositoryToAgree }

/** The repository a folder is in (its main folder) and the branch checked out there. */
export interface FolderBranch { root: string; branch: string }

/** What the window can ask for and is told of pull requests and issues on GitHub. */
export interface EditablePullRequest {
  id: string
  url: string
  login: string
  title: string
  body: string
}

export type PullRequestEditResult = { ok: true; edit: EditablePullRequest } | { ok: false; error: string; conflict?: true }

export interface PullRequestsApi {
  updatePullBranch(sessionId: string, root: string, branch: string, url: string, head: string, base: string): Promise<UpdateBranchResult>
  /** The pull requests of these repositories (their main folders), by branch, as the GitHub CLI reports them; none without it. */
  pullRequests(roots: string[], links?: { root: string; branch: string; number: number }[]): Promise<Record<string, Record<string, PullRequest>>>
  /** For each of these folders on this computer, its repository and the branch checked out now; none for one outside git, with no branch checked out, or on the default branch. */
  folderBranches(folders: string[]): Promise<Record<string, FolderBranch>>
  /** What a person typed to link to a session (a number or a page's address): a pull request as found in that repository, or an issue's address. */
  checkPullRequestToTie(root: string, text: string): Promise<{ ok: true; pullRequest: PullRequest } | { ok: true; issue: string } | { ok: false; error: string; number?: number }>
  /** Every repository's together: as read a moment ago, or read now when `again`. */
  pullRequestsOverview(again?: boolean): Promise<PullRequestsOverview>
  /** The pull requests at these addresses on github.com with their checks, by address in small letters; one never read is left out. */
  linkedPullRequests(urls: string[]): Promise<Record<string, LinkedPullRequest>>
  /** The checks (CI) of some pull requests (each its repository and number), by `<root>\n<number>`. */
  pullRequestChecks(items: { root: string; number: number }[]): Promise<Record<string, PullRequestCheck[]>>
  /** Whether each thread on lines is resolved, by its first comment (none for one GitHub did not tell of); null when that cannot be read. */
  resolvedPullRequestThreads(root: string, number: number): Promise<Record<number, boolean> | null>
  /** Resolves the thread on lines begun with this comment, or takes that back, as the account shown (`login`). */
  resolvePullRequestThread(root: string, number: number, url: string, comment: number, resolved: boolean, login: string): Promise<{ ok: true } | { ok: false; error: string }>
  listPullRequestReviewComments(root: string, number: number): Promise<{ ok: true; more: boolean; comments: PullRequestReviewComment[] } | { ok: false; error: string }>
  reviewSuggestion(root: string, number: number, key: string, part: number, apply: boolean): Promise<{ folder: string; applied: boolean; file?: BranchFile } | { error: string }>
  pullRequestReviewActor(root: string, number: number): Promise<{ ok: true; login: string } | { ok: false; error: string }>
  writePullRequestReviewComment(root: string, number: number, request: ReviewCommentWrite): Promise<{ ok: true } | { ok: false; error: string }>
  pullRequestReviewView(root: string, number: number, url: string): Promise<PullRequestReviewView>
  /** Sends the person's review in one request, as this account, only while the pull request's head is the commit they saw. */
  submitPullRequestReview(root: string, number: number, url: string, login: string, review: ReviewToSubmit): Promise<PullRequestReviewSent>
  editPullRequest(root: string, number: number, before: EditablePullRequest, title: string, body: string): Promise<PullRequestEditResult>
  pullRequestActivity(root: string, number: number): Promise<{ ok: true; activity: PullRequestActivity; edit?: EditablePullRequest } | { ok: false; error: string }>
  /** A pull request's commits or the files it changes (with their diffs), read when its view shows them. */
  pullRequestParts(root: string, number: number, part: 'commits' | 'files', since?: CommitsBetween): Promise<PullRequestPartsReply>
  /** Closes or reopens the branch's pull request, only as the account the person was shown (`login`), as do the three writes below. */
  changePullRequestState(root: string, branch: string, confirmedUrl: string, state: 'open' | 'closed', login: string): Promise<PullRequestStateReply>
  /** The branch's pull request as it stands for merging (read when the person opens the merge, and `settled` as they press to merge). */
  pullRequestMergeView(root: string, branch: string, confirmedUrl: string, settled?: boolean): Promise<PullRequestMergeView>
  /** Merges the branch's pull request, only if its head is still the commit the person saw. The remote branch may be deleted by choice. */
  mergePullRequest(root: string, branch: string, confirmedUrl: string, method: MergeMethod, head: string, login: string, remove?: boolean): Promise<PullRequestStateReply>
  /**
   * Turns GitHub's auto-merge on (merged this way once checks and reviews allow, only while its
   * head is the commit the person saw) or off (method null) for the branch's pull request.
   */
  autoMergePullRequest(root: string, branch: string, confirmedUrl: string, method: MergeMethod | null, head: string, login: string): Promise<PullRequestStateReply>
  /** Marks the branch's pull request, a draft, ready for review, as the account shown (`login`). */
  readyPullRequest(root: string, branch: string, confirmedUrl: string, login: string): Promise<PullRequestStateReply>
  pullRequestReviewers(root: string, branch: string, confirmedUrl: string): Promise<PullRequestReviewers>
  /** Asks these people to review the branch's pull request; who is asked now, or why not. */
  requestPullRequestReviewers(root: string, branch: string, confirmedUrl: string, logins: string[], login: string): Promise<{ ok: true; requested: string[] } | { ok: false; error: string }>
  githubIssues(folder: string): Promise<{ ok: true; issues: GitHubIssue[] } | { ok: false; error: string }>
  githubIssueBody(folder: string, url: string): Promise<{ ok: true; body: string } | { ok: false; error: string }>
  /** The latest pull requests and issues of the folder's repository, for the `#` in a message box. */
  githubReferences(folder: string): Promise<GithubReferencesReply>
  /** The open pull requests of the folder's repository: as read in the last half minute, or read now when `again`. */
  projectPullRequests(folder: string, again?: boolean): Promise<ProjectPullRequestsReply>
  githubBudget(): Promise<{ ok: true; rows: GitHubBudgetRow[] } | { ok: false; error: string }>
  /** The message asking an agent to fix a pull request's failing checks (with the ends of their logs), or why there is none. */
  pullRequestCheckLog(root: string, number: number, link: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  /** `agreed`: the repository the person agreed to, when the answer before asked for that. */
  fixChecksText(root: string, number: number, agreed?: string): Promise<FixChecksReply>
  /** Auto-fix on for a session's pull request: kept by the app, which answers while no window is open, and across a restart. */
  autoFixOn(sessionId: string, root: string, number: number): Promise<void>
  /** Auto-fix off for a session. */
  autoFixOff(sessionId: string): Promise<void>
  /** The sessions Auto-fix is on for now. */
  autoFixSessions(): Promise<string[]>
  /** Told when that set changed without a window asking (the pull request ended, the session went). */
  onAutoFixChanged(listener: () => void): () => void
  /** The next question Auto-fix waits for an answer to, given to one window only; null when there is none. */
  takeAutoFixQuestion(): Promise<{ sessionId: string; agree: RepositoryToAgree } | null>
  /** The person's answer to it: Auto-fix goes on, or is turned off for that session. */
  answerAutoFixQuestion(sessionId: string, yes: boolean): Promise<void>
  /** Told when Auto-fix has a question. */
  onAutoFixQuestion(listener: () => void): () => void
  /** Opens the page of a branch's pull request in the browser. False when none was found. */
  openPullRequest(root: string, branch: string): Promise<boolean>
}
