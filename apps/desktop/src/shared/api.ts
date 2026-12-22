// The bridge between the renderer and the main process. The preload script
// exposes an object of this shape as `window.oyakata`.

import type { GithubReference, Bot, BotChange, BotLookAround, BotDraft, BotStop, LiveMcpServer, McpAddRequest, McpScope, McpServerRow } from '@oyakata/core'
import type { BrowserAccessRequest, Item, MobileAct, SessionMailAct, SessionCommandAct, MailNotNow, ScheduledRun, ScheduledTask, StatePatch, AgentDefaults, DefaultPermission, AgentHookEvent, AgentInfo, ApprovalAnswer, ApprovalRequest, SecretRequest, BranchChanges, ChangeGroup, CopiedIn, FolderListing, SavedFile, TextFile, ChatEntry, AttentionMarks, ClaudeNames, CliReply, WindowCliRequest, CommandItem, KeepAwakeMode, ModelChoice, PullRequest, PullRequestToWorkOn, RecordedPatch, SessionStatus, SessionWorktree, SignInState, AgentReadiness, VendorId, VendorUsage, ChatAttachment, ClaudeContextBreakdown, ClaudeStreamEvent, ClaudeTask, ClaudeStreamStart, HistoryVendor, PastConversation, PastConversationDetails, PastTranscript, PastTurn, PullRequestCheck, ChatItem } from '@oyakata/core'
import type { UsageBreakdownAnswer } from '@oyakata/core'
import type { TurnSource, AgentGoal, CodexGoalChange, GitHubBudgetRow, MergeMethod, PullRequestActivity, PullRequestCommit, PullRequestFile, PullRequestToMerge, ProjectPullRequest, ShortcutKeyChoices, SystemRoom, UpdateChannel, UpdateMode } from '@oyakata/core'
import type { ChatFindHit } from './chatFindText'

/** What a bot's row says of its waking by itself (see main/botWakes.ts). */
export interface BotWakeInfo {
  stop: BotStop | null
  /** Why its last wake failed, when that paused it; when that was, and whether the person kept it paused in Your turn since. */
  failed?: string
  failedAt?: number
  failedSeen?: boolean
  /** Why its looks failed in a row, when that stopped it looking around; when that was, and whether the person has seen that in Your turn. */
  lookFailed?: string
  lookFailedAt?: number
  lookFailedSeen?: boolean
  /** What it looked at, hours and all, when it stopped: the settings open with these when it is turned on again. */
  lookWas?: BotLookAround
  /** When it looks around next (the start of that hour), when it does and is not due now. */
  nextLookAt?: number
  /** How much is kept for it. */
  kept: number
  /** Its wakes today, and how many it has. */
  wakes: number
  allowed: number
}

/** A bot's wake: the text given to its work conversation (made first when new, the last one then put away). */
export interface BotWorkStart {
  botId: string
  sessionId: string
  isNew: boolean
  previous?: string
  text: string
}
import type { ChatOutline } from './chatOutline'

/** Part of a conversation, from where a line starts to the end of its last whole line. */
export interface ChatPart {
  entries: ChatEntry[]
  from: number
  to: number
  /** What the line the part was read around is (its first message, reply or call), for a chat to show it. */
  landing?: string
  /** It runs to the end of the file (all but a line still being written). */
  end: boolean
  /** The file's size when it was read. */
  size: number
}

/** What the chat's find found in parts of a conversation the chat has not read, in the file's order. */
export interface ChatFound {
  hits: ChatFindHit[]
}

export interface SessionResourcesSnapshot {
  room: SystemRoom | null
  processes: { id: string; pid: number }[]
}

/** The session host restarted (how many sessions it ran, each starting again), or why it was not. */
export type HostRestartReply = { ok: true; sessions: number } | { ok: false; error: string }

export const TERMINAL_WINDOW_PREFIX = 'oyakata-terminal:'

export interface BrowserDownload {
  id: string
  name: string
  path: string
  received: number
  total: number
  status: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  mayOpen?: boolean
}

export type BrowserDownloadAction = 'cancel' | 'open' | 'reveal' | 'dismiss'
export type BrowserStorageType = 'cookies' | 'cache' | 'siteData'
export type BrowserSiteDataResult = 'cleared' | 'site-changed' | 'failed'
export type BrowserShortcut = 'find' | 'address' | 'new-tab' | 'annotate' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'area-next' | 'area-previous'

/** The phone's page: open or not, and on which port of this computer (see main/mobile.ts). */
export interface MobileStatus {
  open: boolean
  port: number
  error?: string
  /** A phone's removal could not be saved yet; it is tried again until it is. */
  removalUnsaved?: true
}

/** What Tailscale has on this computer, for reaching the phone's page (see mobile.ts in main). */
export interface TailscaleState {
  installed: boolean
  running?: boolean
  /** This computer's name in the tailnet (`name.tailnet.ts.net`). */
  host?: string
  /** The person this computer belongs to, as Tailscale names them. */
  ownerLogin?: string
  /** Whether the tailnet gives HTTPS certificates (turned on once, in Tailscale's admin console). */
  httpsReady?: boolean
  /** The page's address, while Tailscale serves it. */
  url?: string
}

/**
 * The phone's way in through a relay (see main/relay.ts): whether one is set up on this computer,
 * the connection to it, how many phones are connected through it, and what the QR code needs to
 * reach this computer there while connected.
 */
export interface RelayStatus {
  configured: boolean
  state: 'off' | 'connecting' | 'connected' | 'error'
  error?: string
  phones: number
  invite?: { relay: string; pcId: string; key: string }
}

/** A pairing code, for the QR code a phone reads (once, before it expires). */
export interface MobilePairing {
  code: string
  expiresAt: number
}

/** A phone paired with this computer. */
export interface MobileDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt?: number
  /** Its page is open and connected now. */
  connected?: boolean
}

/** Whether a vendor CLI is installed and signed in, the models it offers, and what it starts with by default. */
export interface AgentCheck {
  vendor: VendorId
  command: string
  /** null when it could not be told (no command, or the check timed out). */
  installed: boolean | null
  signIn: SignInState
  /** When Claude Code's sign-in ends (ms), as its check names it: only the date, nothing of the account. */
  loginExpiresAt?: number
  /** What these come to: whether it can be started now (see agentReadiness). */
  readiness: AgentReadiness
  /** Set when only whether its program is here was looked at and its own CLI was not run (see RUN_WHEN_CHOSEN): `readiness` then says nothing of sign-in. */
  notRun?: true
  models: ModelChoice[]
  /** The model, effort and permission mode it starts with when Oyakata passes none, as far as its files tell. */
  defaults: AgentDefaults
  detail?: string
  /** The check gave no answer in time (as against one that could not be read). */
  timedOut?: true
  /** These are from an earlier check, and the CLI is being asked again: check again shortly for its answer. */
  renewing?: true
}

/** A repository's worktrees other than its main folder, each with its branch ('' on none). */
export interface WorktreeList {
  /** The repository's main folder. */
  root: string
  worktrees: { path: string; branch: string }[]
}

export interface WorkLocation {
  path: string
  cwd: string
  branch: string | null
  commit: string
  dirty: boolean
}

export interface WorkLocationPlan {
  root: string
  from: WorkLocation
  to: WorkLocation
  blocked: 'changes' | 'different-commit' | null
  revision: string
}

/** `restart`: its agent was stopped for the move, and the page starts it again where the session is now. */
export type WorkLocationResult = { ok: true; restart?: true } | { ok: false; error: string; restart?: true }

/** A worktree made for a new session: where it is, its branch, and the folder the session runs in. */
export type CreateWorktreeResult =
  /** `olderBase`: that remote branch could not be fetched, and the copy fetched earlier was used. */
  | { ok: true; root: string; path: string; branch: string; cwd: string; copied: string[]; keepsBranch?: true; olderBase?: string; others?: { root: string; path: string; branch: string }[] }
  | { ok: false; error: string }

/**
 * What removing a session's worktree would lose, to ask about first: files with changes not
 * committed, files git ignores that are not as in the main folder (a changed `.env`), and
 * whether its branch has commits that are in no other branch.
 */
/**
 * What a folder has checked out: a branch, or no branch (a detached HEAD) at a commit, with
 * a branch that points at it when there is one (`origin/main`).
 */
export type GitHead = { branch: string } | { detached: true; commit: string; at: string | null }

export interface WorktreeState {
  changes: string[]
  ignored: string[]
  /** Null when it could not be found out. */
  unmerged: boolean | null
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
 * link in it to a folder elsewhere (`error`: its path) cannot be taken away: what is there would go too.
 */
export type RemoveWorktreeResult =
  | { ok: true; branch: 'deleted' | 'kept-unmerged' | 'gone' | 'kept' }
  | { ok: false; reason: 'changes' | 'error' | 'link'; error?: string }

export interface FileContentMatch {
  path: string
  line: number
  column: number
  text: string
  /** SHA-256 of the decoded text, without a leading BOM. */
  revision: string
  excerpt: string
}

export interface FileContentSearch {
  matches: FileContentMatch[]
  partial: boolean
}

export interface TerminalSize {
  cols: number
  rows: number
}

export interface ProjectPreview {
  id: string
  name: string
  executable: string
}

export type SpawnReply = { ok: true; statusSource: StatusSource; previewUrl?: string } | { ok: false; error: string }

export interface SpawnRequest {
  /** Starting a fresh agent conversation, as opposed to restoring one. */
  freshStart?: boolean
  sessionId: string
  vendor: VendorId
  cwd: string
  /** A Claude chat: the user already trusted this folder here (Claude Code's own record is read in the main process). */
  folderTrusted?: boolean
  /** The other folders of its project, for its agent to work in too. Those not there, or not trusted, are left out. */
  folders?: string[]
  /** Command to start inside the user's shell. Empty starts a plain shell. */
  command: string
  cols: number
  rows: number
  /** Codex: look for the conversation ID this fresh launch creates. */
  findVendorSession?: boolean
  /**
   * Grok Build in a terminal: the conversation it runs (the ID it was given with --session-id, or
   * the one it resumes), whose record tells its status (see grokWatch.ts).
   */
  conversationId?: string
  /** Vendor conversation IDs that belong to other sessions. */
  takenVendorSessionIds?: string[]
  /** Claude Code: fast mode on or off for this session; unset leaves it to the user's settings. */
  fastMode?: boolean
  /** Environment variables the user set for this agent (settings). */
  env?: Record<string, string>
  /** A plain shell session: the shell to start, and its arguments, instead of the default one. */
  shell?: { file: string; args: string[] }
  /** A preview explicitly selected from the shell's project configuration. */
  projectPreview?: string
  /** The worktree a setup shell is preparing. */
  worktreeSetup?: SessionWorktree
  /**
   * Take up the terminal a session host left running for this session (see `adoptable`) instead of
   * starting one; the reply is not ok when there is none any more.
   */
  adopt?: boolean
  /**
   * A chat-only agent's startup. The command is found and started with no shell.
   * Codex may start from a copy of another conversation.
   */
  stream?: Omit<ClaudeStreamStart, 'settingsFile'> & { fork?: string; beforeTurn?: string }
}

export const DRAFT_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

export interface DraftAttachment extends ChatAttachment {
  id: string
  name: string
  /** Its size in bytes, so the message box can say what will not go as it is. */
  size: number
}

/** `named`: an image the agent gets by its path, not as a picture (one of the chat's, in the conversation already). */
export type DraftAttachmentSource = { path: string; named?: boolean } | { data: Uint8Array; mime: string }

export interface PreparedDraftAttachment {
  id: string
  path: string
}

export interface CodexFollowUp {
  id: number
  text: string
  attachments: readonly ChatAttachment[]
}

export type CodexFollowUpEdit =
  | { kind: 'add'; text: string; attachments: readonly ChatAttachment[] }
  | { kind: 'edit'; id: number; text: string }
  | { kind: 'move'; id: number; by: -1 | 1 }
  | { kind: 'delete' | 'send'; id: number }

/**
 * Where a session's status comes from: the vendor's hooks, an estimate from
 * terminal activity, or nothing (plain shells).
 */
export type StatusSource = 'hooks' | 'activity' | 'none'

/** A status hook reported by an agent running in a session. */
export interface AgentEvent extends AgentHookEvent {
  /** Empty when the hook names no session; then `vendorSessionId` identifies it. */
  sessionId: string
  /** The vendor's own session ID, when the event carries one. */
  vendorSessionId?: string
}

/** The keep-awake setting, and whether the app is holding the computer awake right now. */
export interface KeepAwakeStatus {
  mode: KeepAwakeMode
  active: boolean
}

export interface AppInfo {
  version: string
  /** Running from source (`pnpm dev`), not an installed copy. */
  isDevBuild: boolean
  /** The update folder this build was made with, used while the Update from setting names none. */
  defaultUpdateFolder?: string
}

/** Where an update stands. Only installed copies check for updates. */
export type UpdateStatus =
  /** Not checked (development builds never check). */
  | { kind: 'none' }
  | { kind: 'checking' }
  | { kind: 'up-to-date'; checkedAt: number }
  | { kind: 'available'; version: string }
  | { kind: 'downloading'; version: string; percent: number }
  | { kind: 'ready'; version: string }
  /** The only newer version is still being built: it has no files yet. */
  | { kind: 'preparing'; version: string }
  | { kind: 'failed'; message: string }

export type StageChangeResult = 'ok' | 'filtered' | 'failed'
export type StageHunkResult = StageChangeResult | 'stale' | 'too-large'

export interface ChangePatch extends RecordedPatch {
  /** A revision for the exact uncommitted text diff, when individual hunks can be staged. */
  hunkRevision?: string
  hunkTooLarge?: true
  /** Ranges between the displayed hunks, addressed by their original row indices. */
  unchanged?: { revision: string; gaps: ReadonlyArray<{ row: number; count: number }> }
  revealed?: RecordedPatch['lines']
}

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

export type CreateFolderEntryReply = { path: string } | { error: 'name' | 'exists' | 'unavailable' | 'protected' }
export type RenameFolderEntryReply = { path: string } | { error: 'name' | 'exists' | 'unavailable' | 'protected' }
export interface FolderTextMatch {
  path: string
  relative: string
  line: number
  column: number
  preview: string
}
export interface FolderTextSearch {
  matches: FolderTextMatch[]
  limited: boolean
}

export type PullRequestStateReply = { ok: true; pullRequest: PullRequest } | { ok: false; error: string }
/** A pull request as it stands for merging, and the account the merge would be made as. */
/** A pull request's commits or files, as read for its view; `more` when there are more than were read. */
export type PullRequestPartsReply =
  | { ok: true; part: 'commits'; commits: PullRequestCommit[]; more: boolean }
  | { ok: true; part: 'files'; files: PullRequestFile[]; more: boolean }
  | { ok: false; error: string }
export type PullRequestMergeView = { ok: true; merge: PullRequestToMerge; login: string } | { ok: false; error: string }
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

export interface CodexSideQuestion {
  id: string
  sessionId: string
  threadId: string
  model: string
  question: string
}

/** A side question to an Antigravity chat (see acpSideQuestion.ts). */
export interface AcpSideQuestion {
  id: string
  sessionId: string
  conversationId: string
  question: string
}

export interface ClaudeSideQuestion {
  id: string
  sessionId: string
  conversationId: string
  model?: string
  question: string
}

export type CodexSideReply =
  | { ok: true; answer: string }
  | { ok: false; error: 'not-ready' | 'busy' | 'stopped' | 'failed' }

export type CodexReviewResult = 'started' | 'busy' | 'not-ready' | 'permissions-pending' | 'failed'

export type CodexTurnDiff =
  | { turnId: string; status: 'working' | 'unavailable' | 'too-large' }
  | { turnId: string; status: 'ready'; diff: string }

export const GITHUB_REACTIONS = ['+1', '-1', 'laugh', 'confused', 'heart', 'hooray', 'rocket', 'eyes'] as const
export interface PullRequestReviewComment {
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
}
export type ReviewCommentWrite = { id: number; login: string; url: string } & (
  { kind: 'reply'; body: string } | { kind: 'reaction'; reaction: typeof GITHUB_REACTIONS[number] }
)

/** Offered only inside the corresponding dialog. The revision binds the exact tips under review. */
export type HistoryChange =
  | { kind: 'amend'; revision: string; head: string; author: string; subject: string }
  | { kind: 'lease'; revision: string; head: string; expected: string; replaced: number }

export interface ChangesPublishState {
  branch: string
  revision: string
  staged: string[]
  commitRevision?: string
  history?: HistoryChange
  noRemotes: boolean
  origin?: string
  github?: string
  /** Anything uncommitted, staged or not, untracked files included. */
  dirty: boolean
  /** Commits on this branch that origin does not have, and commits origin has that it does not. */
  ahead: number
  behind: number
  /** The branch is the one origin takes new work on (its default branch). */
  isDefault: boolean
}
export interface PullRequestDraft { login: string; base: string; title: string; body: string }
export interface RepositoryDraft { login: string; name: string; private: boolean }
export type RepositoryDraftResult = { ok: true; draft: RepositoryDraft } | { ok: false; error: string }
/** A drafted commit message (`message`) or pull request text (`title`, `body`), for the person to edit. */
export type ChangesTextDraftResult = { ok: true; message?: string; title?: string; body?: string } | { ok: false; error: string }
export type PullRequestDraftResult = { ok: true; draft: PullRequestDraft } | { ok: false; error: string }
/** A page to show (closed with closeHtmlPreview), null where the file does not exist, or 'unavailable'. */
export type ChangePreviewSide = { token: string; url: string } | null | 'unavailable'
export interface ChangePreviews { revision: string; before: ChangePreviewSide; after: ChangePreviewSide }
/** `inUse`: held by another worktree of the repository. `remote`: only a remote has it yet. */
export interface CheckoutBranches { current: string | undefined; local: string[]; remote: string[]; inUse: string[] }
/** `detail` is what git said. The error `agents-at-work` asks for a confirmation. */
export type SwitchBranchResult = { ok: true } | { ok: false; error: string; detail?: string }

/** `detail` is Git's own lines about a failure, shown under the app's sentence. */
export type PublishResult = { ok: true; url?: string } | { ok: false; error: string; detail?: string; repositoryCreated?: true | 'unknown' }

export type OperationResult = 'ok' | 'failed' | 'filtered' | 'stale'
export interface GitOperation { kind: 'merge' | 'rebase'; token: string; conflicts: string[] }
export interface ProjectTools {
  servers: string[]
  skills: { name: string; source: string }[]
  plugins: { name: string; enabled: boolean }[]
}

/** A file that tells an agent how to work in a folder, or what Claude Code learned there. */
export interface InstructionFile { scope: 'project' | 'user' | 'memory'; name: string; path: string; exists: boolean }

/** A server of `claude mcp list`; `project` is declared in the folder's .mcp.json, and `off` is turned off there for this person. */
export interface McpServerInfo extends McpServerRow { project: boolean; off: boolean }
export type McpListResult = { ok: true; servers: McpServerInfo[] } | { ok: false; error: string }
/** `error` is the CLI's own last words, empty when the request was not fit to run. */
export type StreamMcpOp = { kind: 'status' } | { kind: 'reconnect'; name: string } | { kind: 'toggle'; name: string; enabled: boolean }
export type StreamMcpResult = { ok: true; servers: LiveMcpServer[] } | { ok: false; error: string }
export type McpResult = { ok: true } | { ok: false; error: string }

export interface MemorySnapshot {
  freeBytes: number
  totalBytes: number
  appWorkingSetBytes: number | null
}

export interface SessionAnnouncement {
  sessionId: string
  title: string
  reason: import('@oyakata/core').Attention
}

export interface OyakataApi {
  projectTools(folder: string): Promise<ProjectTools | null>
  /** The instruction files and memory of a session's folder: those there, and the project's that can be made. */
  instructionFiles(folder: string): Promise<InstructionFile[] | null>
  /** Makes an empty AGENTS.md or CLAUDE.md in the folder. False when it was not made. */
  createInstructionFile(folder: string, name: 'AGENTS.md' | 'CLAUDE.md'): Promise<boolean>
  /** Claude Code's MCP servers in a folder, as its own `claude mcp list` reports them (it checks each one). */
  mcpList(folder: string): Promise<McpListResult>
  mcpAdd(folder: string, request: McpAddRequest): Promise<McpResult>
  mcpRemove(folder: string, name: string, scope?: McpScope): Promise<McpResult>
  /** Opens the CLI's own sign-in for a server (it may open the browser) and waits for it to end. */
  mcpLogin(folder: string, name: string): Promise<McpResult>
  mcpLogout(folder: string, name: string): Promise<McpResult>
  mcpSwitch(folder: string, name: string, enabled: boolean): Promise<McpResult>
  /** Ask a running chat what fills its context without sending a message. */
  streamContext(sessionId: string): Promise<ClaudeContextBreakdown | null>
  /** Lets a running Claude chat work in one more folder. False when it did not take. */
  streamAddDirectory(sessionId: string, folder: string): Promise<boolean>
  /**
   * A running Claude chat's MCP servers as it has them now, after the change if one is asked for:
   * reconnect one, or turn one on or off. The answer is the chat's own.
   */
  streamMcp(sessionId: string, op: StreamMcpOp): Promise<StreamMcpResult>
  memorySnapshot(): Promise<MemorySnapshot>
  platform: string
  /** An automated test drives this window (it is hidden, and counts as the one in front). */
  testRun: boolean
  /** OYAKATA_LANGUAGE, when set: the language to use as the system's (tests use English). Empty otherwise. */
  languageOverride: string
  appInfo(): Promise<AppInfo>
  telemetryBlock(): Promise<'environment' | 'build' | null>
  /** Counts a use of a feature that only the window knows about (docs/telemetry.md). */
  countFeature(feature: 'handoff' | 'changes' | 'jump' | 'search'): void
  updateStatus(): Promise<UpdateStatus>
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
  /** Whether the window is maximized, and when that changes (for the maximize button Linux's top bar draws). */
  windowMaximized(): Promise<boolean>
  onWindowMaximized(listener: (maximized: boolean) => void): () => void
  /** Quits, installs the downloaded update and starts the new version. */
  restartToUpdate(): void
  /** Whether restarting to update leaves the sessions running (their host stays), so nothing is cut off. */
  updateKeepsSessions(): Promise<boolean>
  /** The app is about to quit (Quit completely): the page says whether it may. */
  onQuitAsked(listener: () => void): () => void
  /** The page is about to ask the user: the app waits, and the window (closed, maybe) is shown first. */
  quitAsking(): Promise<void>
  /** Whether to quit. */
  answerQuit(answer: boolean): void
  /** Checks for an update now. The result arrives through onUpdateStatus. */
  checkForUpdates(): void
  downloadUpdate(): void
  setUpdateMode(mode: UpdateMode): void
  /** Where updates come from: a folder on this computer, or GitHub Releases when null. */
  setUpdateFolder(folder: string | null): void
  /** Whether a downloaded update is installed when Oyakata quits. */
  setInstallUpdatesOnQuit(on: boolean): void
  /** Which releases on GitHub to update to (the Update channel setting). */
  setUpdateChannel(channel: UpdateChannel): void
  /** Keep the computer awake: always, while agents work, or never. */
  setKeepAwake(mode: KeepAwakeMode): void
  keepAwakeStatus(): Promise<KeepAwakeStatus>
  onKeepAwakeStatus(listener: (status: KeepAwakeStatus) => void): () => void
  /** Whether the system opens Oyakata at login (it keeps the setting); null where it cannot (Linux, a development build). */
  openAtLogin(): Promise<boolean | null>
  /** Sets it; the answer is what the system has after. */
  setOpenAtLogin(on: boolean): Promise<boolean | null>
  loadState(): Promise<unknown>
  /** The New session pages in the state that an earlier run of the app left. */
  newPagesFromBefore(): Promise<string[]>
  rememberModel(vendor: VendorId, model: string): void
  /** The first session guide and its suggested agent, or false once seen or on a later run. */
  firstRun(): Promise<false | { agent?: VendorId }>
  /** The guide seen or put off: not shown again. */
  firstRunSeen(): Promise<void>
  /**
   * A change this window made to the state, as a patch (see core's statePatch.ts), numbered: the
   * main process keeps the state, and says when it has applied it (onStateApplied).
   */
  sendStatePatch(n: number, patch: StatePatch): void
  onStateApplied(listener: (n: number) => void): () => void
  /** Another window's change, applied after this window's patches up to `n`. */
  onStatePatched(listener: (patch: StatePatch, n: number) => void): () => void
  /** Shows a workbench in a window of its own (the window showing it already, if one does). */
  openWindow(workbenchId: string, at?: { x: number; y: number }): void
  /** Where the pointer is, when that is out of every window of the app (a tab was let go there); else null. */
  pointerOutside(): Promise<{ x: number; y: number } | null>
  /** The tab of a window made for one is dragged (null: no more), so the other windows can take it. */
  tabDragged(tab: { sessionId: string; workbenchId: string } | null): void
  onTabDragged(listener: (tab: { sessionId: string; workbenchId: string } | null) => void): () => void
  /** Settings… is picked in the menu at the top of the screen (macOS). */
  onOpenSettings(listener: () => void): () => void
  /** This window closes: the tab it was made for goes back first (see core's tabWindow.ts). */
  onPutBack(listener: () => void): () => void
  /** The workbenches other windows show (each window shows one, and no two the same). */
  workbenchesElsewhere(): Promise<string[]>
  /** Every running session's status (each told as it changes with onAgentStatus). */
  agentStatuses(): Promise<[string, SessionStatus][]>
  sessionResources(): Promise<SessionResourcesSnapshot>
  /**
   * Restarts the session host, for one that has stuck: every session it runs ends, and starts again
   * on a new one, its conversation continued (see onHostRestarted). Resolves once the new one runs.
   */
  restartSessionHost(): Promise<HostRestartReply>
  /**
   * The session host was restarted: the sessions this window is to start again (those whose
   * terminal it looked after), and of them those cut off in the middle of a turn, to ask to go on.
   */
  onHostRestarted(listener: (sessionIds: string[], working: string[]) => void): () => void
  /** Opens or closes the phone's page (see MobileStatus). */
  mobileOpen(open: boolean): Promise<MobileStatus>
  /**
   * What this window is to do in sessions' terminals (taken once), and each done: what a phone
   * asked, and messages from other sessions to type in (`oyakata session send`).
   */
  phoneActs(): Promise<{ n: number; sessionId: string; act: MobileAct | SessionMailAct | SessionCommandAct }[]>
  /**
   * Whether a phone's act was done; for a message from another session not typed in, why (see
   * typeMail); 'unsure' for one typed into Claude Code's input box as it works, never seen sent.
   */
  phoneActDone(n: number, ok: boolean | 'unsure', why?: MailNotNow): void
  /** The message a phone started a session with did not go: its agent ended, or was not ready in time. */
  phoneMessageNotSent(sessionId: string): void
  /**
   * Scheduled tasks' runs this window is to start (see startScheduledRun in the main process), and
   * bots' wakes (what came in, for their work conversations: see startBotWork), taken once.
   */
  scheduledStarts(): Promise<({ n: number; task: ScheduledTask } | { n: number; bot: BotWorkStart })[]>
  /**
   * One of them started (or why not); for a bot's wake, whether what it was given went, or that the
   * work conversation to be replaced is in use, so nothing was changed (`inUse`).
   */
  scheduledStarted(n: number, result: { ok: true; sessionId: string; sent?: boolean } | { ok: false; error: string; inUse?: true }): void
  /** Whether a bot's work conversation is not to be replaced now: it is shown, or a message is on its way into it. */
  botWorkInUse(sessionId: string): Promise<boolean>
  onScheduledWaiting(listener: () => void): () => void
  /** One of them the main process stopped waiting for: it is not to be done now. */
  onScheduledExpired(listener: (n: number) => void): () => void
  /** The scheduled tasks and their latest runs. */
  scheduledTasks(): Promise<{ tasks: ScheduledTask[]; runs: Record<string, ScheduledRun[]> }>
  /** The items (see main/items.ts), and each change to them. */
  items(): Promise<Item[]>
  onItemsChanged(listener: (items: Item[]) => void): () => void
  /** The person's answer to an item's question: kept on it, then for the window to give to `sessionId` as `message`. */
  /** `askedAt`: the time of the question answered, so an answer meant for an earlier one is not taken. */
  answerItem(n: number, answer: { choice: number } | { text: string }, askedAt: number): Promise<{ ok: true; sessionId: string; message: string } | { ok: false; error: string }>
  /** Whether the answer reached the session that asked (said in the item's log). */
  itemAnswerSent(n: number, sent: boolean): void
  /** The person has seen that item n, done for them, is done: its ending done at `closedAt`. */
  itemSeen(n: number, closedAt: number): void
  /** Takes up a bot's suggestion: its bot is given it. */
  takeItem(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** Moves an item to a bot (its ID) or to the person ('person'). While its owner is at work it is not moved unless `anyway`: `busy` names them. */
  assignItem(n: number, to: string, anyway?: boolean): Promise<{ ok: true } | { ok: false; error: string; busy?: string }>
  /** Dismisses a bot's suggestion. */
  dismissItem(n: number): Promise<{ ok: true } | { ok: false; error: string }>
  /** Adds a task or replaces the one with its ID; null when it is not a valid task. */
  /** `editing`: the form of a task that exists is being saved, so whether it is paused stays as it is. */
  saveScheduledTask(task: ScheduledTask, editing?: boolean): Promise<ScheduledTask | null>
  removeScheduledTask(id: string): Promise<void>
  /** Runs a task now, apart from its schedule. */
  runScheduledTaskNow(id: string): Promise<ScheduledRun | null>
  onScheduledChanged(listener: () => void): () => void
  /** Called when a phone has asked this window for something (see phoneActs). */
  onPhoneActsWaiting(listener: () => void): () => void
  /** The bots made (see bots.ts in the main process). */
  bots(): Promise<Bot[]>
  /** Makes a bot and its folder. Its workbench and first conversation are then the page's to add, with the ids given. */
  createBot(draft: BotDraft): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  updateBot(id: string, change: BotChange): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  /** Gives a bot a new conversation with the person (its id as homeSessionId), for the page to start. */
  newBotConversation(id: string): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }>
  /** Removes a bot's record. Its folder is left, and its path given back. */
  removeBot(id: string): Promise<{ ok: true; folder: string } | { ok: false; error: string }>
  onBotsChanged(listener: () => void): () => void
  /** What each bot's row says of its waking by itself, by bot id (told of changes with onBotsChanged). */
  botWakes(): Promise<Record<string, BotWakeInfo>>
  /** "Allow 10 more today". */
  allowMoreWakes(botId: string): Promise<void>
  /** "Keep paused" in Your turn, for the pause its failed wakes made at `at`. */
  botFailureSeen(botId: string, at: number): void
  /** "Mark as read" in Your turn, for the stop its failed looks made at `at`. */
  lookFailureSeen(botId: string, at: number): void
  /** "Resume" in Your turn, for the pause its failed wakes made at `at`: false when that is no longer the pause there. */
  botFailureResume(botId: string, at: number): Promise<boolean>
  mobileStatus(): Promise<MobileStatus>
  tailscaleState(): Promise<TailscaleState>
  /** Serves the phone's page through Tailscale (in the tailnet only), or stops. */
  tailscaleServe(on: boolean): Promise<{ ok: boolean; error?: string }>
  /** A new pairing code; null while the page is closed. */
  mobilePair(): Promise<MobilePairing | null>
  mobileDevices(): Promise<MobileDevice[]>
  removeMobileDevice(id: string): Promise<void>
  renameMobileDevice(id: string, name: string): Promise<void>
  /** Called when a phone is paired or removed. */
  onMobileDevices(listener: () => void): () => void
  relayStatus(): Promise<RelayStatus>
  /** Turns the relay on or off (kept in the settings); connected while the phone's page is open. */
  relayUse(on: boolean): Promise<RelayStatus>
  /** Called when the relay connects or goes, or a phone does through it. */
  onRelayStatus(listener: (status: RelayStatus) => void): () => void
  detachedTerminalIds(): Promise<string[]>
  onDetachedTerminalIds(listener: (sessionIds: string[]) => void): () => void
  /** Stops the worktree's processes only if all its sessions are idle and off-screen. */
  sleepWorktree(sessionId: string, path: string): Promise<string[]>
  onWorktreeSlept(listener: (sessionIds: string[]) => void): () => void
  /** Another window set the size of a terminal this one draws too. */
  onTerminalSize(listener: (sessionId: string, size: TerminalSize) => void): () => void
  onWorkbenchesElsewhere(listener: (workbenchIds: string[]) => void): () => void
  /** Shows a session in the window that shows the workbench, bringing that window to the front. */
  showSessionInWindow(workbenchId: string, sessionId: string, highlight?: boolean): void
  onConversationHistoryMove(listener: (step: -1 | 1) => void): () => void
  /**
   * The sessions whose terminal this window looks after, of those it draws: what is done to a
   * terminal unasked is done by one window only. Told when it changes.
   */
  onOwnedTerminals(listener: (sessionIds: string[]) => void): () => void
  pickFolder(): Promise<string | null>
  /** Clones a Git address (https or ssh) into a new folder in `parent`: the folder, or git's own words when it cannot. */
  cloneRepository(address: string, parent: string): Promise<{ ok: true; folder: string } | { ok: false; error: string; cancelled?: boolean }>
  /** Stops the clone this window is making, and takes away the folder it made. */
  cancelClone(): Promise<void>
  /** Where the clone is, as git says it. */
  onCloneProgress(listener: (progress: { step: string; percent: number | null }) => void): () => void
  /** Makes a folder of its own for a session started without a project. */
  createScratchFolder(): Promise<string>
  /** Asks for files to attach; empty when none were chosen. */
  pickFiles(): Promise<string[]>
  /** A small picture of an image file, as a data URL; null when it is not one. */
  imagePreview(path: string): Promise<string | null>
  /**
   * Opens a file (relative paths from the folder given), or, as asked, shows it in its folder
   * (`reveal`) or opens it in VS Code (`editor`). An editor opens it at the line (and column) `at` names. Resolves to why it could not, or '' when it did.
   */
  openFile(path: string, cwd?: string, how?: 'open' | 'reveal' | 'editor' | `editor:${string}`, at?: { line: number; column?: number }): Promise<string>
  sessionPdfUrl(path: string, cwd?: string): Promise<string | null>
  openMedia(path: string, cwd?: string): Promise<string | null>
  closeMedia(url: string): void
  /** The code editors installed here (VS Code, Cursor, …), in the order they are offered. */
  editors(): Promise<{ id: string; label: string }[]>
  /** Opens an image a tool gave (its `oyakata-image:` address) in the program the system picks; resolves to why it could not, or ''. */
  openChatImage(address: string): Promise<string>
  /**
   * Where an image of the chat (its `oyakata-image:` address, or a pasted one's data URL) is, to
   * name it in a message instead of sending the picture again: `source`, the file a tool read it
   * from, while that file still holds the same picture (not changed since `readAt`, when the tool's
   * result was recorded); else the app's copy. Null when there is none.
   */
  chatImagePath(image: string, source?: string, readAt?: number): Promise<string | null>
  /** The address of an image a Grok Build reply names (`images/<name>`) in its conversation; null when it holds none of that name. */
  grokImageNamed(conversation: string, name: string): Promise<string | null>
  /** An image the chat names, as a data URL to show in the app; null when it cannot be shown (missing, too large). */
  imageFile(path: string, cwd?: string): Promise<string | null>
  /** A small picture and the size of a PNG or JPEG the chat names inside the session's folder, for a hover; null otherwise. */
  imagePeek(path: string, cwd?: string): Promise<{ url: string; width: number; height: number; bytes: number } | null>
  /** The main folder of the git repository a folder is in, or null when it is in none. */
  repositoryRoot(folder: string): Promise<string | null>
  /** The setup command in the repository's oyakata.yaml, and whether it was allowed as it is; null when none. */
  repoSetup(root: string): Promise<{ command: string; hash: string; allowed: boolean } | null>
  allowRepoSetup(root: string, hash: string): Promise<boolean>
  projectPreviews(folder: string): Promise<{ entries: ProjectPreview[]; invalid?: true }>
  /** The worktrees of the repository a folder is in (but its main folder), or null outside git. */
  listWorktrees(folder: string): Promise<WorktreeList | null>
  /** The worktree a folder is in, when it is one of a repository's other worktrees; else null. */
  worktreeOf(folder: string): Promise<SessionWorktree | null>
  workLocationPlan(sessionId: string, target: string): Promise<WorkLocationPlan | null>
  changeWorkLocation(sessionId: string, target: string, revision: string): Promise<WorkLocationResult>
  gitMissing(): Promise<boolean>
  /** What a folder has checked out now (see GitHead), or null outside git. */
  gitHead(folder: string): Promise<GitHead | null>
  /** Of these folders, the ones that are not there. */
  missingFolders(folders: string[]): Promise<string[]>
  /** The repositories in each of these folders that is in none itself, by the folder. */
  repositoriesInside(folders: string[]): Promise<Record<string, string[]>>
  /** Working changes and commits since the usual base, or just the chosen committed comparison. */
  branchChanges(folder: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison): Promise<BranchChanges>
  /** Local branches of the session's repository available for comparison. */
  comparisonBranches(folder: string): Promise<string[]>
  /** The branches the session's checkout can be switched to. */
  checkoutBranches(folder: string): Promise<CheckoutBranches | null>
  /** Switches the checkout to a branch, or creates it; `working` are the folders of agents at work. */
  switchBranch(folder: string, name: string, create: boolean, working: readonly string[], confirmed: boolean): Promise<SwitchBranchResult>
  /** The recent commits reachable from the checked-out commit. */
  comparisonCommits(folder: string): Promise<ComparisonCommit[]>
  /** The branch, staged files and origin of a checkout, with the revisions its actions must match. */
  changesPublishState(folder: string, dialog?: 'commit' | 'push'): Promise<ChangesPublishState | null>
  confirmHistoryChange(folder: string, change: HistoryChange, message: string): Promise<PublishResult>
  previewChangesRepository(folder: string, revision: string): Promise<RepositoryDraftResult>
  publishChangesRepository(folder: string, revision: string, draft: RepositoryDraft): Promise<PublishResult>
  /** `owner/name` of the folder's origin when it is on GitHub, whatever is checked out. */
  githubRepositoryOf(folder: string): Promise<string | null>
  /** Commit only what is staged, if the checkout still matches the reviewed revision. */
  commitStagedChanges(folder: string, revision: string, message: string): Promise<PublishResult>
  /** Push the checked-out branch to origin, if the checkout still matches the confirmed revision. */
  pushChangesBranch(folder: string, revision: string): Promise<PublishResult>
  /** Bring origin's new commits on the checked-out branch in by a fast-forward only, if the checkout still matches the confirmed revision. */
  pullChangesBranch(folder: string, revision: string): Promise<PublishResult>
  /** The account, base and default title a new pull request would use. */
  previewChangesPullRequest(folder: string, revision: string): Promise<PullRequestDraftResult>
  /** Create the pull request shown in the draft, for the pushed branch. */
  publishChangesPullRequest(folder: string, revision: string, draft: PullRequestDraft): Promise<PublishResult>
  /** Ask the session's agent (Claude Code) to draft a commit message or a pull request's text from the changes. */
  draftChangesText(folder: string, revision: string, kind: 'commit' | 'pr', sessionId: string, base?: string): Promise<ChangesTextDraftResult>
  /** Discard a file's uncommitted changes. */
  discardChangeFile(folder: string, path: string, untracked: boolean): Promise<OperationResult>
  gitOperation(folder: string): Promise<GitOperation | null>
  continueGitOperation(folder: string, kind: GitOperation['kind'], token: string): Promise<OperationResult>
  abortGitOperation(folder: string, kind: GitOperation['kind'], token: string): Promise<OperationResult>
  stageChangeFile(folder: string, stage: boolean, path: string, oldPath?: string): Promise<StageChangeResult>
  /** Stage one unstaged hunk, or unstage one staged hunk from the displayed revision. */
  stageDiffHunk(folder: string, scope: 'staged' | 'unstaged', path: string, revision: string, hunk: number): Promise<StageHunkResult>
  /** One folder of a session's folder (`sub` from its top, '' for the top); null when it cannot be read. */
  folderEntries(folder: string, sub: string): Promise<FolderListing | null>
  /** Copies files and folders dropped from the file manager into a folder of a session's folder, writing over nothing; null when it is not one. */
  copyIntoFolder(folder: string, sub: string, sources: string[]): Promise<CopiedIn | null>
  /** What git says of a session's folder's files (see parseFileMarks); null outside git. */
  folderStatus(folder: string): Promise<{ out: string; under: string } | null>
  /** Tells onFolderChanged when something in a session's folder changes, until unwatchFolder. False when it cannot be watched. */
  watchFolder(folder: string): Promise<boolean>
  unwatchFolder(folder: string): void
  onFolderChanged(listener: (folder: string) => void): () => void
  documentImage(document: string, ref: string): Promise<string | null>
  /** The pages before and after a changed HTML file, or 'unchanged' when they are still `known`. */
  openChangePreviews(folder: string, group: ChangeGroup, path: string, oldPath: string | undefined, scope: import('@oyakata/core').UncommittedScope | undefined,
    comparison: ChangesComparison | undefined, known: string | undefined): Promise<ChangePreviews | 'unchanged' | null>
  openHtmlPreview(path: string): Promise<{ token: string; url: string } | null>
  /** Keeps a figure's page where a preview tab can open it: the file's path, or null when it is too large. */
  saveHtmlFigure(document: string, title?: string): Promise<string | null>
  closeHtmlPreview(token: string): void
  /** Fires (after writes settle) when the file behind an open preview changed on disk. */
  onHtmlPreviewChanged(listener: (token: string) => void): () => void
  /** A file of a session's folder as text to edit (see TextFile). */
  /** Puts a dropped or pasted image beside a Markdown file; the link to it from there, or null. */
  addDocumentImage(document: string, source: { path: string } | { data: Uint8Array; mime: string }): Promise<string | null>
  readTextFile(path: string): Promise<TextFile>
  /** Resolve a diff path to a file that still exists in this session's working folder. */
  changeFilePath(folder: string, path: string): Promise<string | null>
  fileEditorDiff(path: string): Promise<ChangePatch | null>
  /** Who last changed each line of a file; null where it is not said (outside Git, too large, filtered). */
  fileEditorBlame(path: string): Promise<import('@oyakata/core').BlameRow[] | null>
  createFolderEntry(folder: string, sub: string, name: string, directory: boolean): Promise<CreateFolderEntryReply>
  /** Gives the entry at `path` (from the folder's top, with `/`) another name in its folder; never over one there. */
  renameFolderEntry(folder: string, path: string, name: string): Promise<RenameFolderEntryReply>
  /** Moves the entry at `path` to the trash; false when it could not. */
  trashFolderEntry(folder: string, path: string): Promise<boolean>
  searchFolderText(folder: string, sub: string, query: string): Promise<FolderTextSearch | null>
  /**
   * Saves it, only when its text is still `expected` (as last saved or read; null overwrites all the same).
   * A file not there is written only `anew`, and then only while nothing is there.
   */
  writeTextFile(path: string, text: string, expected: string | null, bom: boolean, anew?: boolean): Promise<SavedFile>
  /** The two image versions for one file in this changes view. */
  changeImages(folder: string, group: ChangeGroup, path: string, oldPath?: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison): Promise<ImageChange | null>
  changeConflict(folder: string, path: string): Promise<ChangeConflict | null>
  /** One file's change in one of those groups, as lines; null when it cannot be shown line by line. */
  changeDiff(folder: string, group: ChangeGroup, path: string, oldPath?: string, scope?: import('@oyakata/core').UncommittedScope, comparison?: ChangesComparison, context?: ChangeContextRequest): Promise<ChangePatch | null>
  /** The pull requests of these repositories (their main folders), by branch, as the GitHub CLI reports them; none without it. */
  pullRequests(roots: string[], links?: { root: string; branch: string; number: number }[]): Promise<Record<string, Record<string, PullRequest>>>
  /** A pull request a person typed to tie to a session's branch (a number or its page's address), as found in that repository. */
  checkPullRequestToTie(root: string, text: string): Promise<{ ok: true; pullRequest: PullRequest } | { ok: false; error: string; number?: number }>
  /** The checks (CI) of some pull requests (each its repository and number), by `<root>\n<number>`. */
  pullRequestChecks(items: { root: string; number: number }[]): Promise<Record<string, PullRequestCheck[]>>
  listPullRequestReviewComments(root: string, number: number): Promise<{ ok: true; comments: PullRequestReviewComment[] } | { ok: false; error: string }>
  pullRequestReviewActor(root: string, number: number): Promise<{ ok: true; login: string } | { ok: false; error: string }>
  writePullRequestReviewComment(root: string, number: number, request: ReviewCommentWrite): Promise<{ ok: true } | { ok: false; error: string }>
  pullRequestActivity(root: string, number: number): Promise<{ ok: true; activity: PullRequestActivity } | { ok: false; error: string }>
  /** A pull request's commits or the files it changes (with their diffs), read when its view shows them. */
  pullRequestParts(root: string, number: number, part: 'commits' | 'files'): Promise<PullRequestPartsReply>
  changePullRequestState(root: string, branch: string, confirmedUrl: string, state: 'open' | 'closed'): Promise<PullRequestStateReply>
  /** The branch's pull request as it stands for merging (read when the person opens the merge). */
  pullRequestMergeView(root: string, branch: string, confirmedUrl: string): Promise<PullRequestMergeView>
  /** Merges the branch's pull request, only if its head is still the commit the person saw. The branch is kept. */
  mergePullRequest(root: string, branch: string, confirmedUrl: string, method: MergeMethod, head: string): Promise<PullRequestStateReply>
  /**
   * Turns GitHub's auto-merge on (merged this way once checks and reviews allow, only while its
   * head is the commit the person saw) or off (method null) for the branch's pull request.
   */
  autoMergePullRequest(root: string, branch: string, confirmedUrl: string, method: MergeMethod | null, head: string): Promise<PullRequestStateReply>
  pullRequestReviewers(root: string, branch: string, confirmedUrl: string): Promise<PullRequestReviewers>
  /** Asks these people to review the branch's pull request; who is asked now, or why not. */
  requestPullRequestReviewers(root: string, branch: string, confirmedUrl: string, logins: string[]): Promise<{ ok: true; requested: string[] } | { ok: false; error: string }>
  githubIssues(folder: string): Promise<{ ok: true; issues: GitHubIssue[] } | { ok: false; error: string }>
  /** The latest pull requests and issues of the folder's repository, for the `#` in a message box. */
  githubReferences(folder: string): Promise<GithubReferencesReply>
  /** The open pull requests of the folder's repository: as read in the last half minute, or read now when `again`. */
  projectPullRequests(folder: string, again?: boolean): Promise<ProjectPullRequestsReply>
  githubBudget(): Promise<{ ok: true; rows: GitHubBudgetRow[] } | { ok: false; error: string }>
  /** The message asking an agent to fix a pull request's failing checks (with the ends of their logs), or why there is none. */
  pullRequestCheckLog(root: string, number: number, link: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  fixChecksText(root: string, number: number): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  /** Opens the page of a branch's pull request in the browser. False when none was found. */
  openPullRequest(root: string, branch: string): Promise<boolean>
  /** Makes a worktree for a new session started in a folder of a repository. */
  /** `options`: where it goes and what its branch starts with (the settings). */
  /** Makes a worktree of the folder's repository; `others`: folders whose repositories get one of the same name too (all of them, or none). */
  createWorktree(folder: string, options?: { folder?: string; branchPrefix?: string; name?: string; from?: string; commit?: string; branch?: string; pullRequest?: string; others?: string[] }): Promise<CreateWorktreeResult>
  /** The branches a new worktree of the folder's repository may start from (newest first), and the default one; null outside a repository. */
  /** The branches a new worktree may start from (and be on), and those checked out in a worktree already. */
  /** A page of the app's browser asked to open a web page in a new window: it opens as a tab. */
  onBrowserOpen(cb: (url: string) => void): () => void
  onBrowserShortcut(cb: (guestId: number, action: BrowserShortcut) => void): () => void
  /** A page of the app's browser began or stopped making sound. */
  onBrowserAudible(cb: (guestId: number, audible: boolean) => void): () => void
  /** The keys chosen for shortcuts (settings.shortcutKeys), so a page of the browser answers to them too. */
  setBrowserShortcutKeys(choices: ShortcutKeyChoices | undefined): void
  /** Ctrl+Shift+T pressed inside a page: the app reopens the last closed page. */
  onBrowserReopen(cb: () => void): () => void
  idleBrowserPosition(guestId: number, url: string): Promise<import('./browserMemory').BrowserPosition | null>
  /** Where the PDF in a page of the browser is being read (page, zoom, offset), or null when it cannot say. */
  pdfReadingPlace(guestId: number): Promise<import('@oyakata/core').PdfView | null>
  browserDownloads(guestId: number): Promise<BrowserDownload[]>
  onBrowserDownloads(cb: (guestId: number, rows: BrowserDownload[]) => void): () => void
  actOnBrowserDownload(guestId: number, id: string, action: BrowserDownloadAction): Promise<boolean>
  /** Electron can clear these data types only for all time, across browser profiles. */
  clearBrowserStorage(range: 'all', types: BrowserStorageType[]): Promise<BrowserSiteDataResult>
  /** Removes all a browser profile kept (it was removed from the settings). */
  forgetBrowserProfile(profile: string): Promise<boolean>
  clearBrowserSiteData(guestId: number, origin: string, cookies: boolean): Promise<BrowserSiteDataResult>
  worktreeStartingPoints(folder: string): Promise<{ root: string; default: string | null; branches: string[]; inUse: string[] } | null>
  /** A GitHub pull request named by its number or its page, in the repository of a folder, as GitHub has it (through gh). */
  worktreePullRequest(folder: string, text: string): Promise<{ ok: true; pullRequest: PullRequestToWorkOn } | { ok: false; error: string }>
  /**
   * The newest past conversations of the agents (Claude Code, Codex), from their own files, and
   * whether there are older ones. A list found lately is given again unless `fresh`.
   */
  pastConversations(limit: number, fresh?: boolean, vendors?: readonly HistoryVendor[]): Promise<{ conversations: PastConversation[]; more: boolean }>
  /** The folders the agents' recent conversations began in that are still there, newest first (up to 8; read only). */
  recentAgentFolders(): Promise<string[]>
  /**
   * The listed conversations whose text has a word (what was said, not only the title), newest first, each with
   * a snippet. Reads the files in the background; a newer search stops the one before. `complete` is false when it stopped early.
   */
  searchPastConversations(word: string, vendors?: readonly HistoryVendor[]): Promise<{ matches: { file: string; snippet: string }[]; complete: boolean }>
  /** A listed conversation's first prompt in full and its latest turns, and whether its folder is there (null: not listed, or unreadable). */
  pastConversationDetails(file: string, vendor: HistoryVendor): Promise<PastConversationDetails | null>
  /** Deletes a listed conversation's file for good (Claude Code and Codex only); false when it was not deleted. */
  deletePastConversation(file: string, vendor: HistoryVendor): Promise<boolean>
  /** Where a Claude Code conversation was launched from (a vendor session ID; '' when not), or null when its record is not found. */
  launchParent(vendorSessionId: string): Promise<string | null>
  pastTranscript(file: string, vendor: HistoryVendor): Promise<PastTranscript | null>
  /** The latest turns of a subagent a session's agent ran (still working or stopped), to read; null when they cannot be. */
  agentChildTurns(sessionId: string, agentId: string): Promise<PastTurn[] | null>
  /** Takes a session's worktree away, with its branch (see RemoveWorktreeResult). */
  /** What removing a session's worktree would lose (see WorktreeState). */
  worktreeState(root: string, path: string, branch: string): Promise<WorktreeState>
  /** The links in a session's worktree to folders outside it: removing it deletes them, not what they lead to. */
  worktreeLinks(root: string, path: string, branch: string): Promise<string[]>
  archivedWorktreeCandidates(): Promise<ArchivedWorktreeCandidate[]>
  cleanArchivedWorktree(id: string, head: string, days?: number): Promise<boolean>
  /** The worktrees ready to clean up, those kept with the reason, and what earlier cleanups did. */
  archivedWorktreeReport(days?: number): Promise<{ ready: ArchivedWorktreeCandidate[]; kept: KeptArchivedWorktree[]; records: WorktreeCleanupRecord[] }>
  worktreeHasChanges(root: string, path: string): Promise<boolean>
  /** A session's worktree taken away outside the app, made again where it was, on its branch (when that is still there). */
  makeWorktreeAgain(root: string, path: string, branch: string): Promise<{ ok: true } | { ok: false; error: string }>
  removeWorktree(root: string, path: string, branch: string, options?: { discardChanges?: boolean; dropBranch?: boolean }): Promise<RemoveWorktreeResult>
  /** Whether a file is there (a relative path is taken from `cwd`); folders do not count. */
  fileExists(path: string, cwd?: string): Promise<boolean>
  /** An editor-readable file in the session that names it, as an absolute path. */
  chatEditorPath(path: string, cwd: string): Promise<string | null>
  /**
   * An agent's commands and skills on disk, for the user and for a folder; with a session that
   * runs as a chat with no terminal, first those it said it takes (its plugins' and MCP servers').
   */
  composerCommands(vendor: string, cwd: string, sessionId?: string): Promise<CommandItem[]>
  /** The names of the commands a chat with no terminal said it takes; null while it has not said. */
  acpCommandNames(sessionId: string): Promise<string[] | null>
  /** A copy of an Antigravity chat's conversation, made by its agent: the copy's ID, or null. */
  acpCopyConversation(sessionId: string): Promise<string | null>
  /** A folder's files, relative to it. */
  composerFiles(cwd: string, sessionId?: string): Promise<string[]>
  findFileContents(folder: string, query: string): Promise<FileContentSearch>
  /** Fresh file lookup. Only a confirmed absence blocks a start. */
  agentMissing(vendor: VendorId, command: string, refresh?: boolean): Promise<boolean>
  /** Whether a conversation's record is in none of the folders its agent may keep it in. False also when that cannot be told. */
  conversationGone(vendor: VendorId, conversationId: string, command: string): Promise<boolean>
  /**
   * Installed and signed in? Cached until `force`; the model lists and default
   * settings are read again each time. `cwd` adds that folder's own settings. `light`: for a list
   * of the agents, running only the CLIs that may run unasked (see agentCheck.ts).
   */
  checkAgent(vendor: VendorId, command: string, force?: boolean, cwd?: string, light?: boolean, account?: string): Promise<AgentCheck>
  /** The newer release of an agent's program than the installed one (its version), or null. */
  agentUpdate(vendor: VendorId): Promise<string | null>
  /** The person's home folder. */
  homeFolder(): Promise<string>
  /** The permission mode the agent starts in when none is passed to it, in that folder, as its settings set it. */
  defaultPermission(vendor: VendorId, cwd: string, account?: string): Promise<DefaultPermission>
  /** Of these commands, the ones whose program is here (by its first word), looked for all at once. */
  findAgents(commands: string[], force?: boolean): Promise<string[]>
  /** Whether Windows has a Linux distribution available to start as a shell. */
  hasWindowsWslShell(): Promise<boolean>
  /** The Git Bash on this computer (Windows), or null. */
  findGitBash(): Promise<string | null>
  /**
   * Subscription usage for the usage bar. Vendors are asked with the given
   * commands; `force` asks again now instead of using a recent reading.
   * `accounts`: the folders of the agents' accounts beside the usual ones, asked too.
   */
  readUsage(commands: Partial<Record<VendorId, string>>, force?: boolean, refreshAgy?: boolean, accounts?: Partial<Record<VendorId, string[]>>, hidden?: readonly VendorId[]): Promise<VendorUsage[]>
  /** The usage breakdown by session opened or closed: the agents' records are read only while it is open. */
  openUsageBreakdown(): void
  closeUsageBreakdown(): void
  /** What each conversation used from `from` on, as counted so far; null when the breakdown is not open. */
  usageBreakdown(from: number): Promise<UsageBreakdownAnswer | null>
  /** New usage readings (a Claude Code session replied, or Codex was read). */
  onUsage(listener: (list: VendorUsage[]) => void): () => void
  /** Lets the window frame and native controls follow the Theme setting. */
  setTheme(theme: 'system' | 'light' | 'dark'): void
  /** Something the app's ☰ menu or a shortcut asks of the window: edit, zoom, full screen, quit, about. */
  menuAction(action: MenuAction): void
  /** Tells the main process the app's language, for the words it shows itself (the About box). */
  setLanguage(language: 'en' | 'ja'): void
  /** Puts text on the clipboard through the main process, which works even when the window is not focused. */
  copyText(text: string): void
  /**
   * Puts a file itself (not its path) on the clipboard, to paste in the file manager: '' when it
   * is there, else why not, in words to show.
   */
  copyFile(path: string): Promise<string>
  /** Asks where to save a copy of a file (a picture the chat names, say), then saves it; resolves to why it could not, or '' (also when the person cancels). */
  saveCopy(path: string, cwd?: string): Promise<string>
  /** The sessions that were in the middle of a turn when the app last went away. */
  workingAtStart(): Promise<string[]>
  /**
   * Asked again and again for a session cut off mid-turn, ready to be asked to go on (`shown`: the
   * window shows it): true gives it its turn, decided for every window together (one at a time, a
   * while apart, with room on the computer, one a window shows first).
   */
  goOnTurn(sessionId: string, shown: boolean, since?: number): Promise<boolean>
  /**
   * Asked again and again before the next agent of those started in turn starts (`since`: when
   * the window began to wait): true lets it start, decided for every window together (one at a
   * time, a while apart, with room on the computer).
   */
  startTurn(sessionId: string, since: number): Promise<boolean>
  /** The sessions the window shows in its panes: those the person can see are read (see main/attention.ts). */
  setShownSessions(sessionIds: string[]): void
  /** The page kept something in its storage: written to disk a moment later (see main/pageStorage.ts). */
  pageStorageChanged(): void
  /** Unsaved file edits and writes still in progress in this window. */
  setFileEdits(dirty: boolean, saving: boolean): void
  /** Marks a session unread or read; the main process keeps the mark. */
  notePrompt(sessionId: string, source: TurnSource): void
  setUnread(sessionId: string, on: boolean, agentStart?: boolean): void
  clearUnread(): void
  /** Whether this window shows Your turn, where an item's question is: the computer does not tell of one the person can see. */
  turnShown(on: boolean): void
  /** The unread marks and each session's last activity, as the main process keeps them, on each change. */
  onAttention(listener: (marks: AttentionMarks) => void): () => void
  onSessionAnnouncements(listener: (changes: SessionAnnouncement[]) => void): () => void
  /** Where a dropped or pasted file is on this computer; empty when it has no file (a pasted screenshot). */
  pathForFile(file: File): string
  /** Saves a pasted image that has no file, and returns where; null when it is not an image this accepts. */
  saveAttachment(data: Uint8Array, mime: string): Promise<string | null>
  draftAttachments(sessionId: string): Promise<DraftAttachment[]>
  addDraftAttachment(sessionId: string, source: DraftAttachmentSource): Promise<DraftAttachment | null>
  removeDraftAttachments(sessionId: string, ids: string[]): Promise<boolean>
  prepareDraftAttachment(sessionId: string, id: string): Promise<PreparedDraftAttachment | null>
  finishDraftSend(sessionId: string, ids: string[], sent: boolean): Promise<void>
  onDraftAttachmentsChanged(listener: (sessionId: string, closed: boolean) => void): () => void
  /** A picture of a part of a page of the app's browser (its <webview>'s contents ID, where the part is in its view), saved: where, or null. */
  picturePagePart(webContentsId: number, rect: { x: number; y: number; width: number; height: number }): Promise<string | null>
  /** A picture of a page of the app's browser as shown (its view's width and height), as a PNG data URL, not saved; or null. */
  picturePage(webContentsId: number, size: { width: number; height: number }): Promise<string | null>
  /** The name other Claude Code sessions send messages to for a conversation, or null when it is not running. */
  messageName(vendorSessionId: string): Promise<string | null>
  /** Starts showing a Claude Code conversation as a chat. Entries arrive through onChatEntries. */
  /** Follows a Claude Code or Codex conversation file. */
  /**
   * `from`: where an earlier reading of it stopped (onChatEntries' `at`), to read only what came after.
   * `fromEnd`: read from the start, a long conversation is read from its end only (onChatEntries' `before`).
   */
  watchChat(sessionId: string, vendor: VendorId, vendorSessionId: string, from?: number, fromEnd?: boolean): Promise<boolean>
  unwatchChat(sessionId: string): void
  /** The part of a conversation before `before`, a few megabytes of it; `from` is where it starts (0: the beginning). */
  readOlderChat(vendor: VendorId, vendorSessionId: string, before: number): Promise<{ entries: ChatEntry[]; from: number }>
  /**
   * A few megabytes of a conversation around `at` (where a line starts), for a chat that goes there;
   * `newer`: from `at` on instead, for one that reads on towards the end. Null when it cannot be read.
   */
  readChatPart(vendor: VendorId, vendorSessionId: string, at: number, newer?: boolean): Promise<ChatPart | null>
  /**
   * Where `query` is in the parts of a conversation the chat has not read (`ranges`: from where a line
   * starts to where one starts, null for the end). A newer search of the same chat replaces it: null.
   */
  findInChat(sessionId: string, vendor: VendorId, vendorSessionId: string, query: string, ranges: [number, number | null][]): Promise<ChatFound | null>
  /** An outline of a conversation, turn by turn, to tell how long the parts a chat has not read would be. */
  outlineChat(vendor: VendorId, vendorSessionId: string): Promise<ChatOutline | null>
  /**
   * What some turns show first and last, without the rest: the question and the last reply at the
   * lines given (where each starts in the file, as in the outline; -1: none), without pictures.
   */
  glimpseChat(vendor: VendorId, vendorSessionId: string, turns: [question: number, reply: number][]): Promise<ChatEntry[][] | null>
  /** A whole conversation, read once, and where its file is (for a handoff). */
  readConversation(vendor: VendorId, vendorSessionId: string): Promise<{ entries: ChatEntry[]; path: string | null }>
  /** The conversation of a session whose agent the chat view does not read (Grok Build, Antigravity, an ACP chat), for a handoff. */
  handoffSource(sessionId: string): Promise<{ items: ChatItem[]; path: string | null }>
  /** Some tool calls of a conversation read again in full, with their results (the page keeps old ones short). */
  readToolDetail(vendor: VendorId, vendorSessionId: string, toolIds: string[]): Promise<ChatEntry[]>
  /**
   * New chat entries; `reset` means start over with these (the first read, or the file was replaced); `at` is where the reading has got to in the file; `caughtUp` once it has read to the file's end (a long one comes in pieces).
   * `before`: these start there, at the end of a long conversation, and what comes before is read with readOlderChat.
   */
  onChatEntries(listener: (sessionId: string, entries: ChatEntry[], reset: boolean, at: number, caughtUp: boolean, before?: number) => void): () => void
  /** Permission prompts open right now (Claude Code), for a window that loads after they arrived. */
  pendingApprovals(): Promise<ApprovalRequest[]>
  /** The answer a session's conversation ends with; empty when there is none to read. */
  lastAnswer(sessionId: string): Promise<string>
  /** Answers a permission prompt from the chat. False when it was already answered elsewhere. */
  answerApproval(id: string, answer: ApprovalAnswer): Promise<boolean>
  /** The prompt was declined in the terminal (Escape): stop holding it. */
  releaseApprovals(sessionId: string): void
  /** A permission prompt was answered from the page: the session's status goes on from it. */
  approvalAnswered(sessionId: string): void
  /** A hook that names no session (Grok Build's shared one), matched to this session by the page. */
  statusHook(sessionId: string, event: AgentEvent): void
  /** The sessions shown as a chat now; Codex's questions are held only for these. */
  setChatsShown(sessionIds: string[]): void
  onApprovalRequest(listener: (request: ApprovalRequest) => void): () => void
  /** The cards an agent's request for a secret shows (see main/secrets.ts). The value is only ever given to `answerSecret`. */
  pendingSecrets(): Promise<SecretRequest[]>
  /** The value the person typed, or null to decline. */
  answerSecret(id: string, value: string | null): Promise<boolean>
  onSecretRequest(listener: (request: SecretRequest) => void): () => void
  onSecretCleared(listener: (id: string, sessionId: string) => void): () => void
  /** The card that asks to let a session's agent use a browser tab (see main/agentBrowser.ts). */
  pendingBrowserAccess(): Promise<BrowserAccessRequest[]>
  answerBrowserAccess(id: string, allow: boolean): Promise<boolean>
  onBrowserAccessRequest(listener: (request: BrowserAccessRequest) => void): () => void
  onBrowserAccessCleared(listener: (id: string, sessionId: string) => void): () => void
  /** An agent asks for its tab: the window opens it, and answers with the id of its page (null if it could not). */
  onAgentBrowserOpen(listener: (id: string, sessionId: string, url: string) => void): () => void
  answerAgentBrowserOpen(id: string, guestId: number | null): void
  onApprovalCleared(listener: (id: string, sessionId: string) => void): () => void
  spawn(req: SpawnRequest): Promise<SpawnReply>
  /** Whether a session host left running when the app last went runs this session's terminal still. */
  adoptable(sessionId: string): Promise<boolean>
  /** Whether the agent of this session has ended, its shell left open (known to the app, however long ago it ended). */
  agentEnded(sessionId: string): Promise<boolean>
  /** The sessions the app has: a terminal a session host left running for any other ends, and what was kept of another's output goes. */
  keepOnlySessions(sessionIds: string[]): void
  /**
   * What a terminal session printed before the app, the session host or the computer was restarted,
   * for its first new start in this run of the app (see terminalHistory.ts); null after that.
   * `rows`: how many rows its terminal has.
   */
  terminalHistory(sessionId: string, rows: number): Promise<{ text: string; size?: TerminalSize; savedAt: number } | null>
  write(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  /** Suspend this page's terminal output while keeping its session running. */
  releaseTerminalView(sessionId: string): void
  /** Replay the output kept by the session host, then resume live output on this page. */
  restoreTerminalView(sessionId: string): void
  /**
   * Ends a session's program. With `again`, only to start it again: what other sessions sent it, and
   * what it and they watch, waits for that.
   */
  kill(sessionId: string, again?: boolean): void
  /** As kill, waiting for it: true once it has ended, false if it had not after a few seconds. */
  stopProcess(sessionId: string, again?: boolean): Promise<boolean>
  /**
   * Puts a Claude Code conversation's files back as they were before one of its messages (its
   * session stopped first), by Claude Code's own rewind of files. `output`: what it said.
   */
  rewindClaudeFiles(req: { command: string; cwd: string; env?: Record<string, string>; conversation: string; messageId: string }): Promise<{ ok: boolean; output: string }>
  onData(listener: (sessionId: string, data: string, again: boolean, size?: TerminalSize) => void): () => void
  /** `error`: why a stream-mode session's process failed, when it said. */
  onExit(listener: (sessionId: string, exitCode: number, error?: string, tail?: string) => void): () => void
  /** A message from the chat to a stream-mode session. False when it is not running. */
  streamSend(sessionId: string, text: string, attachments: readonly ChatAttachment[], source: TurnSource): Promise<boolean>
  codexSideQuestion(req: CodexSideQuestion): Promise<CodexSideReply>
  cancelCodexSideQuestion(sessionId: string, id: string): void
  claudeSideQuestion(req: ClaudeSideQuestion): Promise<CodexSideReply>
  acpSideQuestion(req: AcpSideQuestion): Promise<CodexSideReply>
  codexPlanMode(sessionId: string, toggle?: boolean): Promise<{ enabled: boolean; error?: string }>
  codexFollowUps(sessionId: string): Promise<CodexFollowUp[]>
  editCodexFollowUp(sessionId: string, edit: CodexFollowUpEdit): Promise<boolean>
  onCodexFollowUps(listener: (sessionId: string, entries: CodexFollowUp[]) => void): () => void
  /** A chat-only Codex session's goal (/goal); null with none, or while it does not run. */
  codexGoal(sessionId: string): Promise<AgentGoal | null>
  /** Changes it: resolves to why it could not, or undefined once Codex took it. */
  changeCodexGoal(sessionId: string, change: CodexGoalChange): Promise<string | undefined>
  onCodexGoal(listener: (sessionId: string, goal: AgentGoal | null) => void): () => void
  codexTurnDiff(sessionId: string): Promise<CodexTurnDiff | null>
  onCodexTurnDiff(listener: (sessionId: string) => void): () => void
  /** Stops a stream-mode session's turn. */
  streamInterrupt(sessionId: string): Promise<boolean>
  /** The local CLI's background tasks, by owning session. */
  streamTasks(sessionId: string): Promise<ClaudeTask[]>
  onStreamTasks(listener: (sessionId: string, tasks: ClaudeTask[]) => void): () => void
  streamTaskOutput(sessionId: string, taskId: string): Promise<string | null>
  streamStopTask(sessionId: string, taskId: string): Promise<boolean>
  /** Changes a running stream-mode session's model or permission mode, without starting it again. */
  streamSetOptions(sessionId: string, change: { model?: string | null; permission?: string }): Promise<{ ok: boolean; model?: string }>
  /** A model, effort or permission for a running Codex chat session's next turn (see codexTurnOverrides), without starting it again. */
  codexSetTurnOptions(sessionId: string, overrides: Record<string, unknown>): Promise<boolean>
  /** A new model, effort or mode for a running ACP chat (see acpLiveChange), without starting it again. False when it cannot take it so. */
  acpSetOptions(sessionId: string, change: { config: { configId: string; value: string }[]; mode?: string }): Promise<boolean>
  /** Starts a review in the same Codex chat. Null branch means uncommitted changes. */
  codexReview(sessionId: string, branch: string | null): Promise<CodexReviewResult>
  /** What a stream-mode session's output says beyond its conversation file (see claudeStreamSessions.ts). */
  onStreamEvent(listener: (sessionId: string, event: ClaudeStreamEvent) => void): () => void
  /** A session's status, as where its process runs keeps it, on each change. */
  onAgentStatus(listener: (sessionId: string, status: SessionStatus, source: StatusSource, awaitResult?: boolean) => void): () => void
  onAgentEvent(listener: (event: AgentEvent) => void): () => void
  /** What a subagent that started is doing, read from its record (see core's subagents). */
  onAgentChildDescribed(listener: (sessionId: string, agentId: string, description: string) => void): () => void
  /** The vendor conversation ID of a session was found (Codex). */
  onVendorSession(listener: (sessionId: string, vendorSessionId: string) => void): () => void
  /** Shows the computer's notification for a session (it finished, or needs the user). */
  notify(note: { sessionId: string; title: string; body: string }): void
  /** Plays one of the app's notification sounds at a volume in percent, to try it. */
  playNotificationSound(sound: string, volume: number): void
  /** Puts the number of unread sessions on the taskbar button (`overlay` is its picture, a PNG data URL, for Windows). 0 takes it off. */
  setBadge(count: number, overlay: string | null, description: string): void
  /** A notification was clicked: the window is in front; show its session. */
  /** The window, closed to its icon a while, is about to be folded: the page says what it keeps of its view (`folded`). */
  onFoldAsked(listener: () => void): () => void
  folded(view: unknown): void
  /** What the page folded last kept of its view, once, for the page loaded after it. */
  foldedView(): Promise<unknown>
  /** A notification clicked while the window was folded: its session, once. */
  pendingNotificationClick(): Promise<string | null>
  onNotificationClick(listener: (sessionId: string, highlight?: boolean) => void): () => void
  /** What a Claude Code session says about itself (its status line): model, effort, fast mode, context. */
  onAgentInfo(listener: (sessionId: string, info: AgentInfo) => void): () => void
  /** The same, read from the end of a Codex conversation file. */
  readCodexInfo(vendorSessionId: string, sessionId?: string): Promise<AgentInfo | null>
  /** The `oyakata` command in a session asks for a change; answer each with `answerCli`. */
  onCliRequest(listener: (id: string, sessionId: string, request: WindowCliRequest) => void): () => void
  answerCli(id: string, reply: CliReply): void
  /** Names people gave Claude Code conversations with `/rename`, now and whenever they change. */
  claudeNames(): Promise<ClaudeNames>
  /** The title Claude Code gave a conversation (read from its file), or null when it has given none. */
  claudeAiTitle(vendorSessionId: string): Promise<string | null>
  onClaudeNames(listener: (names: ClaudeNames) => void): () => void
  codexNames(): Promise<[string, string][]>
  onCodexNames(listener: (names: [string, string][]) => void): () => void
}

export type MenuAction =
  | 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'
  | 'zoomIn' | 'zoomOut' | 'resetZoom' | 'fullScreen' | 'reload' | 'devTools'
  | 'minimize' | 'maximize' | 'close' | 'quit' | 'about' | 'logs' | 'reportProblem' | 'copyProblemReport' | 'diagnostics'
