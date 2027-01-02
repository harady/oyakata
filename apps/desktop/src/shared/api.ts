// The bridge between the renderer and the main process. The preload script
// exposes an object of this shape as `window.oyakata`.

import type { CodexMcpAdd, CodexMcpServer, CodexReviewScope, LiveMcpServer, McpAddRequest, McpScope, McpServerRow } from '@oyakata/core'
import type { StatePatch, AgentDefaults, DefaultPermission, AgentHookEvent, AgentInfo, AgentUpdate, ApprovalAnswer, ApprovalRequest, SecretRequest, ChatEntry, AttentionMarks, ClaudeNames, CliReply, WindowCliRequest, CommandItem, KeepAwakeMode, ModelChoice, SessionStatus, SessionWorktree, SignInState, AgentReadiness, VendorId, ChatAttachment, ClaudeContextBreakdown, ClaudeStreamEvent, ClaudeTask, ClaudeStreamStart, HistoryVendor, PastConversation, PastConversationDetails, PastTranscript, PastTurn, ChatItem } from '@oyakata/core'
import type { TurnEnd, TurnSource, AgentGoal, CodexGoalChange, SavedFileProblem, SystemRoom, UpdateChannel, UpdateMode } from '@oyakata/core'
import type { OtherChanges } from '@oyakata/core'
import type { ChatFindHit } from './chatFindText'
import type { FilesBefore, FilesBroughtBack, UndoTurnResult } from './filesBefore'
import type { ChatOutline } from './chatOutline'
import type { BotsApi } from './api/bots'
import type { PhoneApi } from './api/phone'
import type { GitApi } from './api/git'
import type { MachinesApi } from './api/machines'
import type { PullRequestsApi } from './api/pullRequests'
import type { WorktreesApi } from './api/worktrees'
import type { FilesApi } from './api/files'
import type { SettingsFileApi } from './api/settingsFile'
import type { BrowserApi } from './api/browser'
import type { UsageApi } from './api/usage'

// Each part's own types, from here as before.
export type * from './api/usage'
export type * from './api/browser'
export type * from './api/files'
export type * from './api/settingsFile'
export type * from './api/worktrees'
export type * from './api/pullRequests'
export type * from './api/git'
export type * from './api/machines'
export type * from './api/phone'
export type * from './api/bots'

/** What the shell made for a new worktree's setup command starts with, in place of a shell. */
export interface SetupShell {
  file: string
  args: string[]
  worktree: SessionWorktree
  command?: string
}

/** How the setup command of a session's new worktree goes, kept beyond the page the session waits in. */
export interface KeptSetup {
  /**
   * 'looking': whether its repository asks for one; 'asking': the person, whether to run that one;
   * 'closed': Oyakata was closed as it ran, and how it ended is not known.
   */
  state: 'looking' | 'asking' | 'running' | 'failed' | 'closed'
  /** The shell session running the command; '' before there is one. */
  shellId: string
  /** The session's agent waits for it. */
  waiting: boolean
  /** With `shellId`: what the shell runs. */
  launch?: SetupShell
  /** Before that: the worktree, and the folder the session was asked to work in, to look and ask again. */
  tree?: SessionWorktree
  from?: string
}

/** A message a chat keeps until its agent's turn ends. */
export interface QueuedMessage {
  text: string
  vendor: string
  /**
   * Files sent with it, as copies the agent can still read when it is handed over. Kept with the
   * message, so one with files waits its turn too: going at once, it went before those typed first.
   */
  attachments?: readonly ChatAttachment[]
  /** The first message of a session, waiting for its agent to be ready: not one of the queue. */
  first?: true
}

/** Why a session's queued messages wait for the person (Resume), or for the next turn: the last one failed, the app was closed, or the session was stopped (archived or removed, and brought back since, or its session host restarted). */
export type QueuePause = 'failed' | 'closed' | 'stopped'

/** The queued messages a window now gone kept for a session. */
export interface LeftQueue {
  messages: readonly QueuedMessage[]
  pause?: QueuePause
  /** Files attached to them that are there no more. */
  missing?: readonly string[]
}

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

/** A single matching line in the transcript History searched, before any inherited part. */
export interface HistoryLine {
  file: string
  at: number
  length: number
  size: number
  digest: string
}

export interface HistoryMatch extends HistoryLine { snippet: string }
export interface HistoryFind { query: string; itemId?: string }

/** What the chat's find found in parts of a conversation the chat has not read, in the file's order. */
export interface ChatFound {
  hits: ChatFindHit[]
}

export interface SessionResourcesSnapshot {
  room: SystemRoom | null
  processes: { id: string; pid: number }[]
  /** The sessions that run on another machine: what they take there is not known here. */
  elsewhere: string[]
}

/** A session asked to end whose program had not ended after a while (see notStopped.ts). */
export interface NotStopped {
  /** Which program, for `stopAgain`. */
  key: string
  /** Empty when it is not known. */
  title: string
  /** The machine it runs on, by name, when not this computer. */
  machine?: string
  pid: number
  /**
   * `again`: it can be asked to end again. The session host of an earlier version cannot be asked:
   * `quit`, on Windows, where its programs end with it; `alone` elsewhere, where they do not.
   * `apart`: its machine is not connected, so it cannot be told.
   */
  state: 'again' | 'quit' | 'alone' | 'apart'
}

/** What a session takes, with everything it has started. */
export interface SessionUsage {
  bytes: number
  /** Its share of all the computer's processors, 0 to 1. */
  cpu: number
}

/** The session host restarted (how many sessions it ran, each starting again), or why it was not. */
export type HostRestartReply = { ok: true; sessions: number } | { ok: false; error: string }

export const TERMINAL_WINDOW_PREFIX = 'oyakata-terminal:'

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

export interface TerminalSize {
  cols: number
  rows: number
}

/** What a terminal printed before the process it runs now, which the session host does not have. */
export interface TerminalEarlier {
  text: string
  /** The size it was printed at, when known. */
  size?: TerminalSize
  /** When it was written, in ms: set when it is all from before this run of the app. */
  savedAt?: number
}

/** A preview the project's configuration gives a command for: it is started, then opened. */
export interface StartedPreview {
  id: string
  name: string
  executable: string
  /** All it runs, with the variables it sets, as the person reads it before trusting the folder: nothing in it is hidden or left out. */
  command: string
  /** The folder in the project it runs in, when that is not the project's own. */
  folder?: string
}

/** A preview, or only the address of a server the person runs themselves: that one is opened, and nothing is started. */
export type ProjectPreview = StartedPreview | { id: string; name: string; url: string }

/** One configuration that cannot be used, by its name or else its place in the file (from 1), and why. */
export interface PreviewProblem {
  name?: string
  place: number
  why: PreviewProblemWhy
  /** What `why` speaks of. */
  values?: Record<string, string>
}

export type PreviewProblemWhy =
  | 'It needs a name of up to 120 characters.'
  | 'It needs a command (runtimeExecutable or program) or a url.'
  | 'Its {field} could not be read.'
  | 'Its port must be a number from 1 to 65535.'
  | 'Its url must be an http or https address without a user name or password.'
  | 'Its url must be {url} only, without a path or query.'
  | 'Its url must have the same port as its port setting, {port}.'
  | 'Without a command, its url must be on this computer.'

/**
 * A folder's previews. `trust`: the project's folder, which the person has not trusted yet: asked before one starts.
 * `invalid`: the file itself could not be read. `problems`: those left out, each of itself.
 */
export interface ProjectPreviews {
  entries: ProjectPreview[]
  problems?: PreviewProblem[]
  invalid?: true
  trust?: string
}

/** Why a session on another machine ended: the connection to the session host there went (the machine stopped, the network went). */
export const MACHINE_CONNECTION_LOST = 'The connection to its machine was lost'

/** Why a chat does not start in this run of the app: its session host could not be started. Starting the chat again does not help. */
export const HOST_NOT_STARTED = 'Oyakata could not finish getting ready, so chats cannot start. Quit Oyakata completely and open it again.'

/** Why no session starts in this run of the app: whether an earlier one left some running cannot be told, and they would run twice. */
export const HOST_NOT_KNOWN = 'Oyakata could not read session-host.json, so it cannot tell which sessions are still running and starts none. Restart the computer, then open Oyakata again.'

/** Why a session's connection is not made again by itself: how ssh gets to its machine, that it is a distribution of WSL, or how the tries ended. */
export type NotReconnected = 'jump' | 'proxy' | 'key' | 'agent' | 'wsl' | 'given-up' | 'sign-in' | 'host-key'

/** A session whose connection to its machine went: being made again, or `left` to the person. */
export interface CutSession {
  machine: string
  left?: NotReconnected
}

/** What became of a session being reconnected once the person asked for it: it runs here again, its machine is still away, or it has ended. */
export type ReconnectNow = 'back' | 'away' | 'ended'

export type SpawnReply =
  | { ok: true; statusSource: StatusSource; previewUrl?: string }
  /** `replacing`: the session host on another machine is of an earlier version, and replacing it ends the sessions it runs there. */
  | { ok: false; error: string; replacing?: { machine: string; sessions: number } }

export interface SpawnRequest {
  /** Starting a fresh agent conversation, as opposed to restoring one. */
  freshStart?: boolean
  sessionId: string
  vendor: VendorId
  cwd: string
  /** A Claude chat, or a project's preview: the user already trusted this folder here (Claude Code's own record is read in the main process). */
  folderTrusted?: boolean
  /** On another machine: its session host, of an earlier version, is replaced first, the sessions it runs ending (the person agreed). */
  replaceHost?: boolean
  /**
   * On another machine: how often another one had answered to its name (see timesReplaced) when the folder
   * was looked for there. It starts on that machine only, not on one that has taken the name since.
   */
  replacedSeen?: number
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
  /** On another machine: the setup command itself, which runs in the person's own shell there. */
  setupCommand?: string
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
/** The largest file given to an agent on another machine: it is sent whole before the message goes. */
export const FAR_FILE_MAX_BYTES = 100 * 1024 * 1024

/** The longest list of past conversations there is: with more on the computer, the newest of them. */
export const HISTORY_MAX = 5000

/** How long a History search in the text of past conversations may read, and how many conversations it finds at most. */
export const BODY_SEARCH_SECONDS = 15
export const BODY_MATCH_MAX = 40

export interface DraftAttachment extends ChatAttachment {
  id: string
  name: string
  /** Its size in bytes, so the message box can say what will not go as it is. */
  size: number
  /** A folder: only where it is is kept and sent, and `path` is the folder itself. */
  folder?: true
}

/** A folder given to a session on another machine, whose agent could not find it there. */
export interface RefusedFolder {
  refused: 'folder'
  name: string
  machine: string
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
  /** Its files that are there no more: it goes only when the person says so, without them. */
  gone?: readonly string[]
  /** It was queued before the app was closed, and waits for the person or the end of the next turn. */
  closed?: true
}

/**
 * A message for a chat whose agent runs but has not opened its conversation yet (Codex, or an agent
 * spoken to over ACP): kept until it has, and lost with it if that fails. For a sender with no words
 * left on screen, who is told whether it went: `refuse` it, for the sender to try again; or answer only
 * once it is given to the agent, false when that has not come within so many milliseconds (it is not
 * given then).
 */
export type WhileOpening = 'refuse' | number

export type CodexFollowUpEdit =
  | { kind: 'add'; text: string; attachments: readonly ChatAttachment[] }
  | { kind: 'edit'; id: number; text: string }
  | { kind: 'move'; id: number; by: -1 | 1 }
  | { kind: 'delete' | 'send'; id: number }
  /** While one is being edited (`on`), the end of a turn sends none of them. */
  | { kind: 'hold'; on: boolean }
  /** What a window now gone was editing has been taken up: the hold it left is let go. */
  | { kind: 'release-left' }
  /** Whether the words of the one being edited differ from the message: a page that goes with none changed leaves nothing to take up. */
  | { kind: 'changed'; on: boolean }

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
  /** `again`: what was downloaded was gone or damaged when the person asked to restart. */
  | { kind: 'downloading'; version: string; percent: number; again?: true }
  /** `missingRoom`: how many bytes more must be free on the disk to install it, seen when the person asked to restart. `missingOn`: on which drive (as D:), told when two are written to. */
  /** `notBegun`: its installer did not begin when asked, and the app was started again in the same version. */
  | { kind: 'ready'; version: string; missingRoom?: number; missingOn?: string; notBegun?: true }
  /** The only newer version is still being built: it has no files yet. */
  | { kind: 'preparing'; version: string }
  | { kind: 'failed'; message: string }

/** A question of a side chat and its answer, as asked and answered. */
export interface SideExchange {
  question: string
  answer: string
}

/** `before`: what was said in the side chat so far; with nothing there it starts anew (see sideChats.ts). */
export interface CodexSideQuestion {
  id: string
  sessionId: string
  threadId: string
  model: string
  question: string
  before: SideExchange[]
}

/** A side question to an Antigravity chat (see acpSideQuestion.ts). */
export interface AcpSideQuestion {
  id: string
  sessionId: string
  conversationId: string
  question: string
  before: SideExchange[]
}

export interface ClaudeSideQuestion {
  id: string
  sessionId: string
  conversationId: string
  model?: string
  question: string
  before: SideExchange[]
}

export type CodexSideReply =
  | { ok: true; answer: string }
  /** `apart`: its session is on another machine, which is not connected. */
  | { ok: false; error: 'not-ready' | 'untrusted' | 'apart' | 'busy' | 'stopped' | 'failed' }

/** How Codex sets up its sandbox on Windows: with an administrator's approval, or without (weaker). */
export type CodexSandboxMode = 'elevated' | 'unelevated'
/** Why a chat reads only: Codex's sandbox. `asks`: not set up. `done`: set up since; the chat is started again once it is free. */
export interface CodexSandboxNeed {
  phase: 'asks' | 'working' | 'failed' | 'done'
  mode?: CodexSandboxMode
  /** Counts the set-ups asked for: another one has another number. */
  serial: number
  /** An administrator's requirements leave out the one without an administrator. */
  onlyAdmin?: true
}
export type CodexReviewResult = 'started' | 'busy' | 'not-ready' | 'permissions-pending' | 'failed'

export type CodexTurnDiff =
  | { turnId: string; status: 'working' | 'unavailable' | 'too-large' }
  | { turnId: string; status: 'ready'; diff: string }

export const GITHUB_REACTIONS = ['+1', '-1', 'laugh', 'confused', 'heart', 'hooray', 'rocket', 'eyes'] as const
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
export type CodexMcpListResult = { ok: true; servers: CodexMcpServer[] } | { ok: false; error: string }
/** A change to the Codex servers in the person's own settings, which every folder has. */
export type CodexMcpChange =
  | { kind: 'add'; server: CodexMcpAdd }
  | { kind: 'remove' | 'login' | 'logout'; name: string }
  | { kind: 'switch'; name: string; on: boolean }

export interface MemorySnapshot {
  freeBytes: number
  totalBytes: number
  appWorkingSetBytes: number | null
}

export interface SessionAnnouncement {
  sessionId: string
  title: string
  reason: import('@oyakata/core').Attention | 'stopped'
}

/** `failed`: the computer refused the last one. `unsupported`: it has nothing that shows any. */
export type NotificationHealth = 'ok' | 'failed' | 'unsupported'
export type NotificationTest = 'sent' | 'failed' | 'unsupported'

export interface OyakataApi extends BotsApi, BrowserApi, FilesApi, GitApi, MachinesApi, PhoneApi, PullRequestsApi, SettingsFileApi, UsageApi, WorktreesApi {
  projectTools(folder: string): Promise<ProjectTools | null>
  /** The instruction files and memory of a session's folder: those there, and the project's that can be made. */
  instructionFiles(folder: string): Promise<InstructionFile[] | null>
  /** Makes an empty AGENTS.md or CLAUDE.md in the folder. False when it was not made. */
  createInstructionFile(folder: string, name: 'AGENTS.md' | 'CLAUDE.md'): Promise<boolean>
  /** Claude Code's MCP servers in a folder, as its own `claude mcp list` reports them (it checks each one). `account`, here and below: the folder of the account asked about; none for the usual one. */
  mcpList(folder: string, account?: string): Promise<McpListResult>
  mcpAdd(folder: string, request: McpAddRequest, account?: string): Promise<McpResult>
  mcpRemove(folder: string, name: string, scope?: McpScope, account?: string): Promise<McpResult>
  /** Opens the CLI's own sign-in for a server (it may open the browser) and waits for it to end. */
  mcpLogin(folder: string, name: string, account?: string): Promise<McpResult>
  mcpLogout(folder: string, name: string, account?: string): Promise<McpResult>
  mcpSwitch(folder: string, name: string, enabled: boolean): Promise<McpResult>
  /** Codex's MCP servers in a folder, as Codex lists them. It starts none of them. */
  codexMcpList(folder: string, account?: string): Promise<CodexMcpListResult>
  codexMcpChange(folder: string, change: CodexMcpChange, account?: string): Promise<McpResult>
  /** The files putting a running Claude chat's code back to before a message would change; null when it does not say. */
  streamFilesToRestore(sessionId: string, messageId: string): Promise<string[] | null>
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
  /** The page is about to ask the user: the app waits, and the window (closed, maybe) is shown first. False when it took too long to say so: the app asks itself. */
  quitAsking(): Promise<boolean>
  /** Linux: the sessions quitting cuts off besides those whose hooks say they work (a shell running a command, an agent read by its activity that prints). None elsewhere. */
  runningOnQuit(): Promise<string[]>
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
  /** Whether misspelled words are marked, in every window and in the built-in browser. */
  setSpellCheck(on: boolean): void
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
  /** Saved files found damaged or unreadable, to be said once the window has its state. */
  savedFileProblems(): Promise<SavedFileProblem[]>
  /** Whether something Oyakata keeps is waiting for room on the disk, and each change of that. */
  diskFull(): Promise<boolean>
  onDiskFull(listener: (full: boolean) => void): () => void
  /** Whether the computer is about to run out of memory, and each change of that. */
  memoryIsLow(): Promise<boolean>
  onLowMemory(listener: (low: boolean) => void): () => void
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
  agentStatuses(): Promise<[string, SessionStatus, TurnEnd?, number?][]>
  /** For how many minutes each agent at work has not moved, of those still for long (each told as it changes with onQuietSessions). */
  quietSessions(): Promise<[string, number][]>
  sessionResources(): Promise<SessionResourcesSnapshot>
  /** The sessions asked to end that have not; told again each time that changes. */
  notStopped(): Promise<NotStopped[]>
  onNotStopped(listener: (list: NotStopped[]) => void): () => void
  /** Asks for these to end again; true once all have, false when one had not after a while. */
  stopAgain(keys: string[]): Promise<boolean>
  /** What each of these processes takes, with all under it, by process ID; null when it could not be read. Takes a second or two. */
  sessionUsage(pids: number[]): Promise<Record<number, SessionUsage> | null>
  /**
   * Restarts the session host, for one that has stuck: every session it runs ends, and starts again
   * on a new one, its conversation continued (see onHostRestarted). Resolves once the new one runs.
   */
  restartSessionHost(): Promise<HostRestartReply>
  /** The session host is about to be restarted: those of this window's sessions that end with it, to start again after. None when it could not be. */
  onHostRestarting(listener: (sessionIds: string[]) => void): () => void
  /**
   * The session host was restarted: the sessions this window is to start again (those whose
   * terminal it looked after), and of them those cut off in the middle of a turn, to ask to go on,
   * and those that waited for work they had left in the background, to tell that it stopped.
   */
  onHostRestarted(listener: (sessionIds: string[], working: string[], background: string[]) => void): () => void
  /** The sessions that ended as the session host went by itself, and have not been started since; none once they are being started again, or the person closed the line. */
  hostStopped(): Promise<string[]>
  onHostStoppedList(listener: (sessionIds: string[]) => void): () => void
  /** The session host went by itself: those of this window's sessions that end with it, and of them those cut off, as in onHostRestarted. They start again only when asked. */
  onHostStopped(listener: (sessionIds: string[], working: string[], background: string[]) => void): () => void
  /** Starts them all again: each window is told its own (see onHostRestarted). */
  resumeStopped(): void
  /** Leaves them stopped, and says so no more. */
  dismissStopped(): void
  /** Whether the session host takes long to start: the sessions that wait for it say so. */
  hostSlow(): Promise<boolean>
  onHostSlow(listener: (slow: boolean) => void): () => void
  /** The sessions whose connection to their machine went, those being reconnected and those left to the person. */
  reconnecting(): Promise<Record<string, CutSession>>
  /** Whether the machine a place is on is connected to now; true for a folder of this computer. */
  machineConnected(place: string): Promise<boolean>
  onReconnecting(listener: (sessions: Record<string, CutSession>) => void): () => void
  /** Has a session being reconnected tried at once; answers when that try is over. */
  reconnectNow(sessionId: string): Promise<ReconnectNow>
  /** The computer has a network again: machines whose connection went are tried at once. */
  networkBack(): void
  /** Sessions that run here again after their connection went: each still ran on its machine. */
  onTakenUp(listener: (sessionIds: string[]) => void): () => void
  detachedTerminalIds(): Promise<string[]>
  onDetachedTerminalIds(listener: (sessionIds: string[]) => void): () => void
  /** What was typed in a terminal before it connected was not given to it. */
  onKeysNotSent(listener: (sessionId: string) => void): () => void
  /** Another window set the size of a terminal this one draws too. */
  onTerminalSize(listener: (sessionId: string, size: TerminalSize) => void): () => void
  onWorkbenchesElsewhere(listener: (workbenchIds: string[]) => void): () => void
  /** Shows a session in the window that shows the workbench, bringing that window to the front. */
  showSessionInWindow(workbenchId: string, sessionId: string, highlight?: boolean, find?: HistoryFind): void
  /** The mouse's back or forward button was pressed with the pointer `at` this place in the window. */
  onConversationHistoryMove(listener: (step: -1 | 1, at: { x: number; y: number }) => void): () => void
  /**
   * The sessions whose terminal this window looks after, of those it draws: what is done to a
   * terminal unasked is done by one window only. Told when it changes.
   */
  onOwnedTerminals(listener: (sessionIds: string[]) => void): () => void
  /** Keeps how the setup of a session's new worktree goes beyond this page; null: nothing to keep. */
  keepSetup(sessionId: string, setup: KeptSetup | null): void
  /** What a window now gone kept so, this one's from now on; 'elsewhere' while the session waits for it in another window. */
  takeSetup(sessionId: string): Promise<KeptSetup | 'elsewhere' | null>
  /** The messages this window keeps for a session until its agent's turn ends (see main/queuedMessages.ts). */
  keepQueued(sessionId: string, messages: readonly QueuedMessage[], pause?: QueuePause): void
  /** What windows now gone kept for these sessions, this one's from now on. `anew`: this page has just loaded. */
  takeQueued(sessionIds: string[], anew: boolean): Promise<Record<string, LeftQueue>>
  pickFolder(): Promise<string | null>
  /** Where a folder of this computer really is, its links followed; null when that cannot be said, or is on another. */
  realFolder(folder: string): Promise<string | null>
  /** Makes a folder of its own for a session started without a project. */
  createScratchFolder(): Promise<string>
  /** Asks for files to attach; empty when none were chosen. */
  pickFiles(): Promise<string[]>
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
  projectPreviews(folder: string): Promise<ProjectPreviews>
  /**
   * The newest past conversations of the agents (Claude Code, Codex), from their own files, and
   * whether there are older ones. A list found lately is given again unless `fresh`. `there`: the
   * `file` of each that a connected machine lists, also of those past `limit`.
   */
  pastConversations(limit: number, fresh?: boolean, vendors?: readonly HistoryVendor[]): Promise<{ conversations: PastConversation[]; more: boolean; there?: string[] }>
  /** Starts the agents that keep their own conversations to ask for them; true when `pastConversations` now has other ones. */
  askPastConversations(vendors: readonly HistoryVendor[], fresh?: boolean): Promise<boolean>
  /** Asks the other machines that are connected for the conversations agents had there; true when `pastConversations` now has other ones. */
  askPastConversationsThere(fresh?: boolean): Promise<boolean>
  /** The folders the agents' recent conversations began in that are still there, newest first (up to 8; read only). */
  recentAgentFolders(): Promise<string[]>
  /**
   * The listed conversations whose text has a word (what was said, not only the title), newest first, each with
   * a snippet. Reads the files in the background; a newer search stops the one before. `complete` is false when it stopped early.
   */
  searchPastConversations(word: string, vendors?: readonly HistoryVendor[]): Promise<{ matches: HistoryMatch[]; complete: boolean; stopped?: 'matches' | 'time' }>
  /** A listed conversation's first prompt in full and its latest turns, and whether its folder is there (null: not listed, or unreadable). */
  pastConversationDetails(file: string, vendor: HistoryVendor): Promise<PastConversationDetails | null>
  /** Deletes a listed conversation's file for good (Claude Code and Codex only); false when it was not deleted. */
  deletePastConversation(file: string, vendor: HistoryVendor): Promise<boolean>
  /** Where a Claude Code conversation was launched from (a vendor session ID; '' when not), or null when its record is not found. */
  launchParent(vendorSessionId: string): Promise<string | null>
  pastTranscript(file: string, vendor: HistoryVendor): Promise<PastTranscript | null>
  /** The latest turns of a subagent a session's agent ran (still working or stopped), to read; null when they cannot be. */
  agentChildTurns(sessionId: string, agentId: string): Promise<PastTurn[] | null>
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
  /** Fresh file lookup. Only a confirmed absence blocks a start. */
  agentMissing(vendor: VendorId, command: string, refresh?: boolean): Promise<boolean>
  /** Whether a conversation's record is in none of the folders its agent may keep it in. False also when that cannot be told. */
  conversationGone(vendor: VendorId, conversationId: string, command: string): Promise<boolean>
  /** Whether another program surely has a conversation open, on the machine of `folder`, where it was had. False also when that cannot be told. */
  conversationOpenElsewhere(vendor: VendorId, conversationId: string, folder: string): Promise<boolean>
  /**
   * Installed and signed in? Cached until `force`; the model lists and default
   * settings are read again each time. `cwd` adds that folder's own settings. `light`: for a list
   * of the agents, running only the CLIs that may run unasked (see agentCheck.ts).
   */
  checkAgent(vendor: VendorId, command: string, force?: boolean, cwd?: string, light?: boolean, account?: string): Promise<AgentCheck>
  /** The newer release of an agent's program than the installed one (its version), or null. */
  agentUpdate(vendor: VendorId): Promise<AgentUpdate | null>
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
  /** The sessions that were in the middle of a turn when the app last went away, or their session host ended (`host`), or (`background`) waited for work they had left in the background; none that got to work since. */
  workingAtStart(): Promise<{ sessionId: string; background: boolean; host?: true }[]>
  /**
   * Asked again and again for a session cut off mid-turn, ready to be asked to go on (`shown`: the
   * window shows it): true gives it its turn, decided for every window together (one at a time, a
   * while apart, with room on the computer, one a window shows first). `cutOff`: a restart cut it
   * off; null when the person has turned that off in the settings: it is marked unread, not asked.
   */
  goOnTurn(sessionId: string, shown: boolean, since?: number, cutOff?: boolean): Promise<boolean | 'never' | null>
  /** What a session the session host ran on with was waiting for that turn for when the app went away, and waits for still: its own turn, or only its work in the background, was cut off. */
  waitsToGoOn(sessionId: string): Promise<'turn' | 'background' | null>
  /**
   * Asked again and again before the next agent of those started in turn starts (`since`: when
   * the window began to wait): true lets it start, decided for every window together (one at a
   * time, a while apart, with room on the computer).
   */
  startTurn(sessionId: string, since: number): Promise<boolean>
  /** The sessions the window shows in its panes: those the person can see are read (see main/attention.ts). */
  setShownSessions(sessionIds: string[]): void
  /** Desktop drafts and preferences saved before the app's page moved. */
  previousPageStorage(): Promise<[string, string][]>
  /** The page kept something in its storage: written to disk a moment later (see main/pageStorage.ts). */
  pageStorageChanged(): void
  /** The page is seen and has not been drawn for a while (false), or was drawn after all (see main/notDrawn.ts). */
  pageDrawn(drawn: boolean): void
  /** Marks a session unread or read; the main process keeps the mark. */
  notePrompt(sessionId: string, source: TurnSource): void
  setUnread(sessionId: string, on: boolean, agentStart?: boolean): void
  /** Which reply "Your turn" shows of a session as the person answers it, and that it was answered: read, unless another came meanwhile. */
  replyShown(sessionId: string): Promise<number>
  replyRead(sessionId: string, shown: number): void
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
  addDraftAttachment(sessionId: string, source: DraftAttachmentSource): Promise<DraftAttachment | RefusedFolder | null>
  removeDraftAttachments(sessionId: string, ids: string[]): Promise<boolean>
  prepareDraftAttachment(sessionId: string, id: string): Promise<PreparedDraftAttachment | null>
  finishDraftSend(sessionId: string, ids: string[], sent: boolean): Promise<void>
  onDraftAttachmentsChanged(listener: (sessionId: string, closed: boolean) => void): () => void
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
  /** Reads the entire conversation, then asks where to save its Markdown. */
  exportChat(sessionId: string, vendorSessionId: string): Promise<'saved' | 'canceled' | 'busy' | 'unreadable' | 'failed'>
  /**
   * Where `query` is in the parts of a conversation the chat has not read (`ranges`: from where a line
   * starts to where one starts, null for the end). A newer search of the same chat replaces it: null.
   */
  findInChat(sessionId: string, vendor: VendorId, vendorSessionId: string, query: string, ranges: [number, number | null][] | HistoryLine): Promise<ChatFound | null>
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
  answerApproval(id: string, answer: ApprovalAnswer): Promise<boolean | 'unreached'>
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
  /** As stopProcess, for a session that stays open: every window then shows that it has ended, with the way to start it again. */
  endProcess(sessionId: string): Promise<boolean>
  /**
   * Puts a Claude Code conversation's files back as they were before one of its messages (its
   * session stopped first), by Claude Code's own rewind of files. `output`: what it said. What they
   * hold is kept first. With `unkept` nothing was done: these could not be kept (none named: which
   * ones is not known), and `unkeptToo` puts the code back all the same.
   */
  rewindClaudeFiles(req: { sessionId: string; command: string; cwd: string; env?: Record<string, string>; conversation: string; messageId: string; unkeptToo?: boolean }): Promise<{ ok: boolean; output: string; unkept?: string[] }>
  /** What others than Claude changed, from a message on, in files its code would be put back in; those it cannot tell of are left out. */
  otherChanges(conversation: string, messageId: string, paths: string[]): Promise<Record<string, OtherChanges>>
  /** The files last put back for an owner (a session's ID, or changesOwner) that can still be brought back to how they were. */
  filesBefore(owner: string): Promise<FilesBefore | null>
  /** Brings them back. Those changed again since are only named, unless `over`. */
  bringFilesBack(id: string, over: boolean): Promise<FilesBroughtBack>
  /** Forgets what was kept for an owner. */
  dropFilesBefore(owner: string): Promise<void>
  onFilesBefore(listener: () => void): () => void
  onData(listener: (sessionId: string, data: string, again: boolean, size?: TerminalSize, earlier?: TerminalEarlier) => void): () => void
  /** `error`: why a stream-mode session's process failed, when it said. */
  /** `exitCode` is null for a session stopped from the app. */
  onExit(listener: (sessionId: string, exitCode: number | null, error?: string, tail?: string) => void): () => void
  /**
   * A message from the chat to a stream-mode session. False when it is not running, or, with
   * `onlyAtRest`, when it is at work or has a message it has not begun on. `whileOpening`: for a chat
   * whose agent has not opened its conversation yet (see WhileOpening).
   */
  streamSend(sessionId: string, text: string, attachments: readonly ChatAttachment[], source: TurnSource, onlyAtRest?: true, whileOpening?: WhileOpening): Promise<boolean>
  codexSideQuestion(req: CodexSideQuestion): Promise<CodexSideReply>
  cancelCodexSideQuestion(sessionId: string, id: string): void
  claudeSideQuestion(req: ClaudeSideQuestion): Promise<CodexSideReply>
  acpSideQuestion(req: AcpSideQuestion): Promise<CodexSideReply>
  enterPlan(sessionId: string): Promise<{ error?: string; command?: boolean }>
  codexPlanMode(sessionId: string, toggle?: boolean): Promise<{ enabled: boolean; error?: string }>
  /** null: not known yet, as the session is not here and messages are kept for it. */
  codexFollowUps(sessionId: string): Promise<CodexFollowUp[] | null>
  editCodexFollowUp(sessionId: string, edit: CodexFollowUpEdit): Promise<boolean>
  onCodexFollowUps(listener: (sessionId: string, entries: CodexFollowUp[]) => void): () => void
  /** A chat-only Codex session's goal (/goal); null with none, or while it does not run. */
  codexGoal(sessionId: string): Promise<AgentGoal | null>
  /** Has Codex trust hooks that wait for a review (by their IDs): resolves to why it could not, or undefined. */
  trustCodexHooks(sessionId: string, ids: string[]): Promise<string | undefined>
  /** The Codex chats on this computer that read only until Codex's sandbox is set up (Windows), by session. */
  codexSandbox(): Promise<Record<string, CodexSandboxNeed>>
  onCodexSandbox(listener: (needs: Record<string, CodexSandboxNeed>) => void): () => void
  /** Has Codex set it up, as the person pressed for it in this chat. */
  setUpCodexSandbox(sessionId: string, mode: CodexSandboxMode): void
  /** Whether the chat may be started again now, to use a sandbox set up since: nothing is under way or waits in it. */
  reopenForCodexSandbox(sessionId: string): Promise<boolean>
  /**
   * The permission to start the chat again in before the message about to be sent, as it was started by a
   * version of the app that starts Codex another way; null when it takes the message as it runs.
   */
  codexStartAgainFirst(sessionId: string): Promise<string | null>
  /** Asks Codex again for a conversation it did not answer for (`stuck` in `send-queued`). */
  codexOpenAgain(sessionId: string): void
  /** Takes back the messages waiting for such a conversation, as they were sent: they do not go any more. */
  codexTakeBackWaiting(sessionId: string): Promise<{ text: string; attachments: ChatAttachment[] }[]>
  /** Changes the goal: resolves to why it could not, or undefined once Codex took it. */
  changeCodexGoal(sessionId: string, change: CodexGoalChange): Promise<string | undefined>
  onCodexGoal(listener: (sessionId: string, goal: AgentGoal | null) => void): () => void
  codexTurnDiff(sessionId: string): Promise<CodexTurnDiff | null>
  /** Takes the last turn's changes out of the files again: all of them, or none. */
  undoCodexTurn(sessionId: string, turnId: string, unkeptToo?: boolean): Promise<UndoTurnResult>
  onCodexTurnDiff(listener: (sessionId: string) => void): () => void
  /** Stops a stream-mode session's turn. */
  streamInterrupt(sessionId: string): Promise<boolean>
  /** The local CLI's background tasks, by owning session. */
  streamTasks(sessionId: string): Promise<ClaudeTask[]>
  onStreamTasks(listener: (sessionId: string, tasks: ClaudeTask[]) => void): () => void
  streamTaskOutput(sessionId: string, taskId: string): Promise<string | null>
  streamStopTask(sessionId: string, taskId: string): Promise<boolean>
  /** What a command a local chat's turn waits for has written so far, by its tool call; null when none can be shown. */
  streamLiveOutput(sessionId: string, toolId: string): Promise<string | null>
  /** Moves the command or subagent a running tool call of a Claude chat started to the background; false when it could not. */
  streamBackgroundTask(sessionId: string, toolUseId: string): Promise<boolean>
  /** Changes a running stream-mode session's model or permission mode, without starting it again. */
  streamSetOptions(sessionId: string, change: { model?: string | null; permission?: string }): Promise<{ ok: boolean; model?: string }>
  /** Whether a Claude chat's view shows its thoughts: it writes them as summaries from then on, running or when it next starts. */
  streamShowThoughts(sessionId: string, show: boolean): void
  /** A model, effort or permission for a running Codex chat session's next turn (see codexTurnOverrides), without starting it again. 'refused': an administrator's requirements do not allow the permission. */
  codexSetTurnOptions(sessionId: string, overrides: Record<string, unknown>): Promise<boolean | 'refused'>
  /** A new model, effort or mode for a running ACP chat (see acpLiveChange), without starting it again. False when it cannot take it so. */
  acpSetOptions(sessionId: string, change: { config: { configId: string; value: string }[]; mode?: string }): Promise<boolean>
  /** Reviews uncommitted changes (null), a branch comparison, one commit or custom instructions in this chat. */
  codexReview(sessionId: string, scope: CodexReviewScope): Promise<CodexReviewResult>
  /** What a stream-mode session's output says beyond its conversation file (see claudeStreamSessions.ts). */
  onStreamEvent(listener: (sessionId: string, event: ClaudeStreamEvent) => void): () => void
  /** A session's status, as where its process runs keeps it, on each change. */
  onAgentStatus(listener: (sessionId: string, status: SessionStatus, source: StatusSource, awaitResult?: boolean, end?: TurnEnd, resetsAt?: number) => void): () => void
  onQuietSessions(listener: (quiet: [string, number][]) => void): () => void
  onAgentEvent(listener: (event: AgentEvent) => void): () => void
  /** What a subagent that started is doing, read from its record (see core's subagents). */
  onAgentChildDescribed(listener: (sessionId: string, agentId: string, description: string) => void): () => void
  /** The vendor conversation ID of a session was found (Codex). */
  onVendorSession(listener: (sessionId: string, vendorSessionId: string) => void): () => void
  /** Shows the computer's notification for a session (it finished, or needs the user). */
  notify(note: { sessionId: string; title: string; body: string }): void
  /** Whether the computer showed the last notification, as far as it says. */
  notificationHealth(): Promise<NotificationHealth>
  /** Sends one to try, and tells what the computer said of it. */
  testNotification(): Promise<NotificationTest>
  /** Opens the computer's own settings for notifications (Windows and macOS). */
  openNotificationSettings(): void
  /** Whether the computer refused a notification saying that an agent needs the person, with none shown since; and each change of that. */
  requestMissed(): Promise<boolean>
  onRequestMissed(listener: (missed: boolean) => void): () => void
  /** Plays one of the app's notification sounds at a volume in percent, to try it. */
  playNotificationSound(sound: string, volume: number): void
  /** Puts the number of unread sessions on the taskbar button (`overlay` is its picture, a PNG data URL, for Windows). 0 takes it off. */
  setBadge(count: number, overlay: string | null, description: string): void
  /** A notification was clicked: the window is in front; show its session. */
  /** The window, closed to its icon a while, is about to be folded: the page says what it keeps of its view (`folded`). */
  onFoldAsked(listener: () => void): () => void
  /** `stay`: it holds a message no agent has taken yet, so it is not to be let go now. */
  folded(view: unknown, stay: boolean): void
  /** What the page folded last kept of its view, once, for the page loaded after it. */
  foldedView(): Promise<unknown>
  /** A notification clicked while the window was folded: its session, once. */
  pendingNotificationClick(): Promise<string | null>
  onNotificationClick(listener: (sessionId: string, highlight?: boolean, find?: HistoryFind) => void): () => void
  /** What a Claude Code session says about itself (its status line): model, effort, fast mode, context. */
  onAgentInfo(listener: (sessionId: string, info: AgentInfo) => void): () => void
  /** The same, read from the end of a Codex conversation file. */
  readCodexInfo(vendorSessionId: string, sessionId?: string): Promise<AgentInfo | null>
  /** All a running session's agent has said about itself so far; null for one not running. */
  readAgentInfo(sessionId: string): Promise<AgentInfo | null>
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
