import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, protocol, shell } from 'electron'
// First of the app's own: it counts the window's calls to every handler set up after it.
import { startProfile } from './debugProfile'
import { editorById, editorUrl, installedEditors } from './editors'
import { openLocalPath, openUrl, revealPath } from './outsideApp'
import { CHAT_IMAGE_SCHEME, chatImageFile, pruneChatImages, serveChatImage, setChatImageFolder } from './chatImages'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs'
import { mkdir, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { homedir, release, type, freemem, totalmem } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import {
  activeWorkbench,
  activateTab,
  applyStatePatch,
  createInitialState,
  diffState,
  rememberModel,
  isStatePatch,
  paneHolding,
  panesOf,
  resumePastConversation,
  savedState,
  sessionOfConversation,
  setPaneSession,
  updateLayout,
  type StatePatch,
  type WindowPlace,
  parseState,
  projectKey,
  sessionsInLayout,
  withoutDrafts,
  MOBILE_PORT,
  mobileSnapshot,
  type MobileSnapshot,
  type MobileAct,
  type SessionMailAct,
  isMailNotNow,
  type MailNotNow,
  type SessionCommandAct,
  type AppState,
  type Session,
  usesCodexAppServer,
  startLaunchOptions,
  sameLaunchOptions,
  vendorCommand,
  vendorEnv,
  claudeHookSettings,
  acpAgentArgs,
  vendorById,
  isPersonsPrompt,
  isValidOptionValue,
  isValidVendorSessionId,
  cleanCodexTurnOverrides,
  cleanStartingPoint,
  repositoryPreference,
  archivedWorktreesToRemove,
  worktreeToDelete,
  claudeStreamArgs,
  claudeTrustsFolder,
  FOLDER_NOT_TRUSTED,
  claudeRewindFilesArgs,
  CLAUDE_FILE_CHECKPOINTS_ENV,
  claudeShowsThinking,
  isClaudeProgram,
  VENDORS,
  type SessionStatus,
  type AgentHookEvent,
  terminalEnv,
  parseEnvLines,
  claudeStatusLineRelay,
  pickClaudeStatusLine,
  codexHookArgs,
  codexHookRelay,
  codexPermissionRelay,
  isOwnGrokHookFile,
  conversationIdFromHook,
  quoteShellArg,
  powershellWords,
  CODEX_GUIDE_POINTER,
  codexGuideConfig,
  codexSetsDeveloperInstructions,
  cleanCommand,
  cleanFolder,
  devDataFolderName,
  installsUpdatesOnQuit,
  compactsIdleClaude,
  parseSettings,
  themeSetting,
  parseClaudeStatusLineInfo,
  isNetworkPath,
  keepAwakeMode,
  type AppSettings,
  type ContextUsage,
  hasLaunchOptions,
  parseClaudePeer,
  peerNameFor,
  sessionEnv,
  withCliEnv,
  CLI_SESSION_VAR,
  CLI_URL_VAR,
  CLI_RUNTIME_VAR,
  AGENT_ENDED_MARK,
  readAgentEndedMark,
  type ClaudePeer,
  type ApprovalAnswer,
  type ChatAttachment,
  type VendorId,
  WINDOW_DEFAULT_SIZE,
  WINDOW_MIN_SIZE,
  subagentDescription,
  subagentMetaPath,
  aboutLines,
  problemReportDraft,
  problemReportUrl,
  REPOSITORY_URL,
  type AboutFacts,
  type ScheduledTask,
  type ChatEntry,
  WORKBENCH_COLOR_HEX,
  isWorkbenchColor,
} from '@oyakata/core'
import { logsFolder, startLog } from './appLog'
import { watchMainThread } from './mainThreadWatch'
import type { AgentEvent, AppInfo, CodexSideQuestion, CodexWorktreeResult, SpawnReply, SpawnRequest, StatusSource, TailscaleState, TerminalSize } from '../shared/api'
import { TERMINAL_WINDOW_PREFIX } from '../shared/api'
import { cleanAttachments, saveAttachment } from './attachments'
import { WindowActs } from './windowActs'
import { DraftAttachments } from './draftAttachments'
import { discoveredCommands, findFileContents, folderFiles, imagePreview } from './composerSources'
import { projectTools } from './projectTools'
import { checkAgent, defaultPermission, findCommands } from './agentCheck'
import { stopHiddenRuns } from './hiddenRun'
import { stopWatchingGrok, watchGrokConversation } from './grokWatch'
import { findInChat, outlineChat, readChatPart, readCodexInfo, readConversation, readNewerChat, readOlderChat, readToolDetail, refreshChatFolders, unwatchAllChats, unwatchChat, unwatchChatsOf, watchChat } from './chatWatch'
import { answerApproval, holdApproval, onApprovals, pendingApprovals, releaseAll, releaseSession, SETTLING_EVENTS, setChatsShown } from './approvals'
import { codexWorktreePlan, sameFolder, createWorktree, createWorktreeForPullRequest, madeWorktree, makeWorktreeAgain, startMadeWorktrees, startingPoints, worktreeForSetup, worktreeOptionsFrom, gitHead, listWorktrees, missingFolders, removeWorktree, repositoryRoot, worktreeOf, worktreeState, worktreeHasChanges } from './worktrees'
import { branchChanges, changeDiff, changeImages, comparisonBranches, comparisonCommits, repoOf, setSessionFolders, stageChangeFile, stageDiffHunk, changeConflict, abortGitOperation, discardChangeFile, gitOperation } from './changes'
import { cleanArchivedWorktree, cleanArchivedWorktreeHead } from './worktrees'
import { changesPublishState, commitStagedChanges, previewChangesPullRequest, publishChangesPullRequest, pushChangesBranch } from './changePublish'
import { HTML_SCHEME, registerHtmlPreview } from './htmlPreview'
import { projectPreviewLaunch, projectPreviews, reservePreviewPort } from './projectPreviews'
import { clearBrowserCookies, clearBrowserSiteData, guardWebviews, picturePart } from './browser'
import { actOnBrowserDownload, browserDownloads } from './browserDownloads'
import { pullRequestPage, pullRequestsOf, viewPullRequest, pullRequestChecks, fixChecksText, pullRequestActivity, githubBudget, changePullRequestState, githubIssues, pullRequestCheckLog, listPullRequestReviewComments, pullRequestReviewActor, writePullRequestReviewComment } from './pullRequests'
import { findPastClaudeConversation, launchParentOf, listPastConversations, pastConversationDetails, pastTranscript } from './history'
import { checkedClaudeResumeId, claudeConversationInUse, claudeResumeArg } from './claudeResume'
import { copyFileToClipboard } from './fileClipboard'
import { stopAllCodexWatches, stopWatchingCodexSession, watchCodexSession } from './codexSessions'
import { hookEndpoints, startHookServer, type HookServer } from '../host/hookServer'
import { keepAwakeStatus, sessionEndedForKeepAwake, setKeepAwakeMode, setWorkingForKeepAwake, startKeepAwake, stopKeepAwake } from './keepAwake'
import { attentionMarks, clearUnread, delegated, noteState, noteStatus, seen, setUnread, startAttention, withAttention, type AttentionNote } from './attention'
import { cliAnswered, handleCli, installCli, installGuidePlugin } from './cli'
import { inventoryCommand } from './cliInventory'
import { keepMailForNextStart, mailNotTaken, mailSessionStopped, mailStatusChanged, restoreHeldMail, sessionStarted, sessionsCommand, startSessionMail } from './sessionMail'
import { stopAsks } from './ask'
import { firstRunSeen, isFirstRun, noteFirstRun } from './firstRun'
import { currentClaudeNames, stopWatchingClaudeNames, watchClaudeNames } from './claudeNames'
import { currentCodexNames, stopWatchingCodexNames, watchCodexNames } from './codexNames'
import { claudeVersion } from './claudeVersion'
import { codexTurnEnded, readUsage, recordClaudeStatusLine, recordCodexRateLimits, startUsage } from './usage'
import { lookNow as lookAtScheduledTasks, removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks, startScheduledTasks, stopScheduledTasks, type ScheduledStart } from './scheduledTasks'
import { initMobile, mobileApproval, mobileChanged, mobileDevices, mobileStatus, newPairing, removeMobileDevice, startMobile, stopMobile, tailscaleServe, tailscaleState } from './mobile'
import { goOnTurn, readSystemRoom } from './goOnTurns'
import { keepWindowPlace, keptWindowsAway, windowGone, windowPlacesChanged, windowsToOpen, type KeptEntry } from './windowPlace'
import { chatEditorPath, localFileRunsWhenOpened, registerFileIpc, sessionPdfUrl } from './files'
import { withDot } from './windowMark'
import { setTrayWords, startTray, stopTray, tellFromTray, type TrayWords } from './tray'
import { builtInUpdateFolder, checkForUpdates, restartToUpdate, setInstallOnQuit, setUpdateFolder, startUpdater, stopUpdater, updateReady, updateStatus } from './updater'
import {
  adoptable,
  adoptTerminal,
  hostHookKeys,
  initSessionHost,
  keepOnlySessions,
  leaveSessionHost,
  prepareSessionHost,
  sessionHostOutlivesUpdate,
  sessionHostRunning,
  endFound,
  foundTerminal,
  foundTerminalPids,
  onFoundStatus,
  setHostHookHandlers,
  spawnPipe,
  spawnTerminal,
  startsShellAfter,
  stopSessionHostAndWait,
  stopSessionHostForUninstall,
  type HookHandlers,
  type Terminal,
} from './sessionHost'
import { electronRuntime } from './hostFiles'
import { takeLoginShellEnv } from './loginShellEnv'
import { isStreamSession, streamEnded, streamInterrupt, streamSend, streamSetOptions, streamStarted, streamStopTask, streamTaskOutput, streamTasks } from './claudeStreamSessions'
import { pipeCommand, wordsCommand } from './pipeCommand'
import { askCodexSideQuestion, cancelCodexSideQuestion } from './codexSideQuestion'
import { acpCancel, acpEnded, acpSend, acpStarted, acpUnwatch, acpWatch, isAcpSession, type AcpStart } from './acpSessions'
import {
  codexFollowUps,
  codexTurnDiff,
  codexPlanMode,
  codexServerEnded,
  codexServerIdle,
  codexServerInterrupt,
  codexServerReview,
  codexServerSend,
  codexServerSetTurnOptions,
  codexServerStarted,
  codexServerStartMail,
  codexServerSteer,
  codexServerTurnUnderWay,
  editCodexFollowUp,
  isCodexServerSession,
  type CodexServerStart,
} from './codexAppServerSessions'
import { renameInTime, renameSyncInTime } from './fileInPlace'
import type { TrackedStatus } from '../shared/statusTracker'
import { execFileHidden } from '../shared/hiddenChild'

const ptys = new Map<string, Terminal>()
/** Sessions' programs told to stop and not ended yet (see pty:stop), by session. */
const ending = new Map<string, Promise<void>>()
/** Sessions whose terminal is being started, and how many times each was stopped (see startTerminal). */
const starting = new Map<string, Promise<SpawnReply>>()
const stops = new Map<string, number>()
const movingCodex = new Map<string, Promise<CodexWorktreeResult>>()
/** A destination process cannot receive messages until the move is committed or reverted. */
const unconfirmedCodex = new Set<string>()
/** Settings files left behind cleared, once the session host is found or started (see whenReady). */
let oldSettingsCleared: Promise<void> = Promise.resolve()
/** Where each running session's status comes from, for a renderer that reconnects. */
const statusSources = new Map<string, StatusSource>()
/** Each running session's status, as where its process runs keeps it (see statusTracker.ts). */
const statuses = new Map<string, TrackedStatus>()
/** The folder each session was started in (for `oyakata ask`, which asks only there). */
const sessionFolders = new Map<string, string>()
/**
 * A window of the app, by its page: the workbench it shows, and what its page shows of the
 * sessions. The first one still open leads: the requests that change the state (the oyakata
 * command) go to its page, and it is the one closed to the icon, folded and shown again.
 */
interface AppWindow {
  win: BrowserWindow
  /** Its page (kept, as the window's is gone once it is destroyed). */
  pageId: number
  /** The workbench it shows; null until its page has the state. */
  workbenchId: string | null
  /** The sessions in its panes (see attention:shown), and those shown as chats (approval:chats). */
  shown: Set<string>
  chats: string[]
  hasFileEdits?: boolean
  fileSaves?: { done: Promise<void>; finish: () => void }
  closeAfterFileSaves?: boolean
  /** Its page's state patches applied here, up to this one (see state:patch). */
  applied: number
  /** The sessions whose terminal its page looks after (see owners). */
  owns: string[]
}
const appWindows = new Map<number, AppWindow>()
/** A detached terminal stays in its original renderer. Its auxiliary window owns no workbench. */
const terminalWindows = new Map<string, { win: BrowserWindow; opener: number }>()

/** The windows still open, the first made first. */
function openWindows(): AppWindow[] {
  return [...appWindows.values()].filter((w) => !w.win.isDestroyed())
}

/** The window that leads (see AppWindow); null when none is open (folded, or not made yet). */
function leadWindow(): BrowserWindow | null {
  return openWindows()[0]?.win ?? null
}

function windowOf(page: Electron.WebContents): AppWindow | undefined {
  return appWindows.get(page.id)
}
/** The app's own endpoint for the agents' hooks, run only when there is no session host to run it. */
let ownHookServer: HookServer | null = null
/** The session host's, made from the keys it gave (kept while they are the same). */
let hostHooks: { keys: object; endpoints: HookServer } | null = null

/** The sessions' hook addresses: the session host's endpoint (it keeps them while the app is away), or the app's own. */
function hooks(): HookServer | null {
  const keys = hostHookKeys()
  if (!keys) return ownHookServer
  if (hostHooks?.keys !== keys) hostHooks = { keys, endpoints: hookEndpoints(keys) }
  return hostHooks.endpoints
}
/** The folder with the `oyakata` command, put first on each session's PATH. */
let cliBinDir: string | null = null

// Development and test hooks:
//   OYAKATA_USER_DATA    use a separate data folder (keeps tests away from your real state)
//   OYAKATA_SCREENSHOT   save a PNG of the window a few seconds after load, then quit
//   OYAKATA_SCREENSHOT_CLICK  before the screenshot, click the button with this exact label
//   OYAKATA_STATUS_SOURCE=activity  skip status hooks and estimate status from terminal activity
//   OYAKATA_KEEP_SESSIONS=1  quitting leaves the session host and its terminals running, to be found again
//   OYAKATA_HOST_RUNTIME=0   the session host runs on the app's own runtime, from its files (as where the app ships no runtime for it)
//   OYAKATA_HIDDEN=1     automated tests: the window stays off screen, out of the taskbar, and never takes focus;
//                        copying keeps the text in the app (globalThis.oyakataTestClipboard), never on the computer's clipboard;
//                        no icon is put in the notification area (globalThis.oyakataTestTray stands in for it)

/**
 * A development build has its own name and data folder, so it can run beside
 * an installed Oyakata without touching its state. Only one Oyakata runs per
 * data folder; a second launch focuses the first one. Each checkout has its
 * own data folder, so builds from two worktrees run side by side.
 */
const isDevBuild = !app.isPackaged
const productName = isDevBuild ? 'Oyakata Dev' : 'Oyakata'
const baseWindowTitle = isDevBuild ? `${productName} (development build)` : productName
app.setName(productName)
if (process.env.OYAKATA_USER_DATA) app.setPath('userData', process.env.OYAKATA_USER_DATA)
else if (isDevBuild) app.setPath('userData', join(app.getPath('appData'), devDataFolderName(app.getAppPath())))
const draftAttachments = new DraftAttachments(app.getPath('userData'))
const launchResume = claudeResumeArg(process.argv.slice(process.defaultApp ? 2 : 1))
const isFirstInstance = app.requestSingleInstanceLock(launchResume ? { claudeResume: launchResume.id ?? '' } : {})
const uninstalling = process.platform === 'win32' && app.isPackaged && process.argv.includes('--stop-session-host-for-uninstall')
// The person's shell's PATH (macOS and Linux: see loginShellEnv.ts), asked for at once, while
// Electron starts.
const loginShellEnv = isFirstInstance && !uninstalling ? takeLoginShellEnv() : Promise.resolve()
const LOGIN_SHELL_WAIT_MS = 3000
if (!isFirstInstance) {
  if (uninstalling) app.exit(1)
  else app.quit()
} else if (!uninstalling) {
  startLog(app.getVersion())
  watchMainThread()
}

const hiddenWindow = process.env.OYAKATA_HIDDEN === '1'
// A test run asked to (OYAKATA_NO_GPU=1, set by the gate while a person is at the computer) draws in
// software, so the graphics card stays the person's. Otherwise it draws as the app does for real.
if (hiddenWindow && process.env.OYAKATA_NO_GPU === '1') app.disableHardwareAcceleration()
// A test run never shows the system's error box for an error nothing caught (it would be on the
// screen of the person at the computer, and wait for them): it is written to the log, and to the
// file a run of the checks names (OYAKATA_E2E_UNCAUGHT), which fails the check that caused it.
if (hiddenWindow)
  process.on('uncaughtException', (err) => {
    console.error('Uncaught in a test run:', err)
    const file = process.env.OYAKATA_E2E_UNCAUGHT
    if (!file) return
    try {
      appendFileSync(file, `${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n\n`)
    } catch {
      // The log has it.
    }
  })
/**
 * Closing the window leaves the app running, with its icon in the notification area (Windows)
 * or the menu bar (macOS): the sessions go on, and so do their notifications and keeping the
 * computer awake. Only quitting completely ends them. Linux, where such an icon often has no
 * place to show, quits on closing as before.
 */
const closesToTray = process.platform === 'win32' || process.platform === 'darwin'
/** Notifications shown lately, kept so they can be clicked (on screen or in the notification center). */
const shownNotifications = new Set<Notification>()
const KEPT_NOTIFICATIONS = 50

/** The phone page's port: fixed, so Tailscale keeps serving it; a development build takes the next one, and a test any it is given. */
function mobilePort(): number {
  const forTest = process.env.OYAKATA_MOBILE_PORT
  if (forTest !== undefined && /^\d+$/.test(forTest)) return Number(forTest)
  return MOBILE_PORT + (isDevBuild ? 1 : 0)
}

/** A test run's Tailscale, as OYAKATA_TEST_TAILSCALE gives it (JSON); none when it gives nothing. */
function testTailscaleState(): TailscaleState {
  try {
    const given = JSON.parse(process.env.OYAKATA_TEST_TAILSCALE ?? '') as TailscaleState
    if (given && typeof given === 'object' && typeof given.installed === 'boolean') return given
  } catch {
    // None given.
  }
  return { installed: false }
}

/** What a phone is shown: the sessions as the state has them, with their status here. */
function phoneSnapshot(): MobileSnapshot {
  const state = parseState(appState())
  if (!state) return { sessions: [], language: uiLanguage }
  return mobileSnapshot(state, (id) => statuses.get(id)?.status ?? 'not-started', uiLanguage)
}

function statePath(): string {
  return join(app.getPath('userData'), 'state.json')
}

/** The update settings as saved, read before the window loads so the first check uses them. */
function savedSettings(): AppSettings {
  try {
    return parseSettings((appState() as { settings?: unknown } | null)?.settings)
  } catch {
    return {}
  }
}

/**
 * A path a session names, made whole: `~/` from the home folder, a relative one from the
 * session's folder. Null for anything that is not a usable path.
 */
function sessionPath(path: unknown, cwd: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\0\r\n]/.test(path)) return null
  // Another computer's files are never looked at: Windows would connect to it, possibly
  // handing it the user's sign-in, and could hang for long when it does not answer.
  if (isNetworkPath(path)) return null
  const home = path.startsWith('~/') || path.startsWith('~\\') ? join(homedir(), path.slice(2)) : path
  const full = isAbsolute(home) || typeof cwd !== 'string' ? home : join(cwd, home)
  return isNetworkPath(full) ? null : full
}

/**
 * Starts the vendor CLI inside the user's shell, so PATH and shims resolve as in a terminal.
 * A plain shell session starts the shell chosen in the settings, when there is one.
 */
function shellFor(command: string, chosen?: { file: string; args: string[] }): { file: string; args: string[] } {
  if (!command && chosen?.file) return { file: chosen.file, args: chosen.args }
  // The shell stays open when the agent ends, and prints that it has (AGENT_ENDED_MARK), however
  // it ends (Ctrl+C included).
  const mark = AGENT_ENDED_MARK.slice(1, -1)
  if (process.platform === 'win32') {
    const args = ['-NoLogo']
    if (command) args.push('-NoExit', '-Command', `try { ${command} } finally { [Console]::Write([char]27 + '${mark}' + [char]7) }`)
    return { file: 'powershell.exe', args }
  }
  const sh = process.env.SHELL || '/bin/bash'
  return command ? { file: sh, args: ['-l', '-c', `${command}; printf '\\033${mark}\\007'; exec ${sh} -l`] } : { file: sh, args: ['-l'] }
}

/** Checks for an installed WSL distribution without starting a distribution. */
function hasWindowsWslShell(): Promise<boolean> {
  const root = process.platform === 'win32' ? process.env.SystemRoot : undefined
  if (!root) return Promise.resolve(false)
  return new Promise((done) => {
    execFileHidden(join(root, 'System32', 'wsl.exe'), ['--list', '--quiet'], { timeout: 4_000, maxBuffer: 64 * 1024, encoding: 'base64' }, (error, out) => {
      if (error) return done(false)
      const bytes = Buffer.from(out, 'base64')
      // Some Windows builds print the list as UTF-16 even when output is piped.
      done(bytes.toString(bytes.includes(0) ? 'utf16le' : 'utf8').trim().length > 0)
    })
  })
}

/**
 * On Windows, an agent started with no PowerShell waiting behind it, and PowerShell started in its
 * terminal once it ends (see HostSpawn.then): the same shell left open as with shellFor, without
 * the 75 MB or so of a PowerShell for every agent while it runs. Found as PowerShell finds it (on
 * PATH, with PATHEXT's endings; npm's .cmd files read for what they start), from the command's
 * words as PowerShell passes them. Null, for shellFor to run it in PowerShell as written: a
 * command beyond plain words (see powershellWords), a program not found there or not startable
 * so, and a session host of an earlier version, which starts no shell after.
 */
async function withoutShell(command: string, env: Record<string, string>): Promise<{ file: string; args: string[]; then: { file: string; args: string[] } } | null> {
  if (process.platform !== 'win32' || !command) return null
  const words = powershellWords(command)
  if (!words) return null
  let started: { file: string; args: string[] }
  try {
    started = wordsCommand(words, { ...process.env, ...env })
  } catch {
    return null
  }
  if (!(await startsShellAfter())) return null
  return { ...started, then: { file: 'powershell.exe', args: ['-NoLogo'] } }
}

async function previewProjectRoot(folder: string): Promise<string> {
  if (!isAbsolute(folder) || isNetworkPath(folder)) throw new Error('The preview folder must be a local folder.')
  const local = await realpath(folder)
  if (isNetworkPath(local)) throw new Error('The preview folder must be a local folder.')
  return (await repoOf(local))?.top ?? local
}

/** Per-session settings files for agent hooks. Recreated on every launch. */
function hooksDir(): string {
  return join(app.getPath('userData'), 'session-hooks')
}

/** Each session's hook files live in a folder of their own. */
function sessionHooksDir(sessionId: string): string {
  return join(hooksDir(), sessionId.replace(/[^\w-]/g, '_'))
}

/**
 * Removes a file or folder of the app's own, if it can. A folder an agent still has a file
 * open in cannot always be removed at once on Windows (EBUSY, ENOTEMPTY): it is tried a few
 * more times, then left for the next start, which clears it again. It never throws, so
 * starting or quitting the app does not fail over a leftover file.
 */
function removeQuietly(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (err) {
    console.warn(`Oyakata could not remove ${path}:`, err)
  }
}

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Claude Code sessions, whose permission prompts the chat view can answer. */
const claudeSessions = new Set<string>()
/** What each Claude Code session last said about itself, so only a change is sent. */
const lastAgentInfo = new Map<string, string>()
/** How full each Claude Code session last said its context window was: when to compact it (see sessionMail.ts). */
const lastContext = new Map<string, ContextUsage>()

/** How full a session's context window is now, as its agent last said; undefined when it has not said. */
function contextOf(sessionId: string): ContextUsage | undefined {
  const said = lastContext.get(sessionId)
  if (said) return said
  const session = parseState(appState())?.sessions.find((s) => s.id === sessionId)
  return session?.vendor === 'codex' && session.vendorSessionId ? readCodexInfo(session.vendorSessionId)?.context : undefined
}

/**
 * A Claude Code status line payload: the plan's usage, and what the session says about
 * itself (model, effort, fast mode, context), sent to the renderer when it changed.
 */
function onStatusLine(payload: unknown, sessionId: string): void {
  recordClaudeStatusLine(payload)
  if (!sessionId || !ptys.has(sessionId)) return
  const info = parseClaudeStatusLineInfo(payload)
  if (!info) return
  if (info.context) lastContext.set(sessionId, info.context)
  const key = JSON.stringify(info)
  if (lastAgentInfo.get(sessionId) === key) return
  lastAgentInfo.set(sessionId, key)
  send('agent:info', sessionId, info)
}
/** Codex sessions, whose finished turns move the usage bar. */
const codexSessions = new Set<string>()

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The name other Claude Code sessions send messages to for this conversation, from Claude Code's session files. */
function claudeMessageName(vendorSessionId: string): string | null {
  const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions')
  let files: string[]
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return null
  }
  const peers: ClaudePeer[] = []
  for (const f of files) {
    const text = readText(join(dir, f))
    // Cheap check first: most files are other conversations.
    const peer = text?.includes(vendorSessionId) ? parseClaudePeer(text) : null
    if (peer) peers.push(peer)
  }
  return peerNameFor(peers, vendorSessionId)
}

/**
 * The Git Bash on this computer, found the way Claude Code finds it: the path it is told, then the
 * bin folder of a git.exe on PATH, then the default install folder. Null when there is none.
 */
function findGitBash(): string | null {
  if (process.platform !== 'win32') return null
  const candidates = [process.env.CLAUDE_CODE_GIT_BASH_PATH ?? '']
  for (const dir of (process.env.PATH ?? '').split(';')) {
    if (existsSync(join(dir, 'git.exe'))) candidates.push(join(dir, '..', 'bin', 'bash.exe'), join(dir, '..', '..', 'bin', 'bash.exe'))
  }
  candidates.push(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'))
  const found = candidates.find((c) => c && existsSync(c))
  return found ? resolve(found) : null
}

/**
 * Whether Claude Code can run a POSIX status line script here. On Windows it
 * runs status lines in Git Bash.
 */
function hasPosixShellForClaude(): boolean {
  return process.platform !== 'win32' || findGitBash() !== null
}

/**
 * Adds the usage relay as the session's status line (see
 * `claudeStatusLineRelay`). It runs the user's own status line, read from the
 * same settings files Claude Code reads, so the terminal shows what it did.
 */
function addUsageStatusLine(settings: Record<string, unknown>, dir: string, cwd: string, sessionId: string): void {
  const hookServer = hooks()
  if (!hookServer || !hasPosixShellForClaude()) return
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const user = pickClaudeStatusLine([
    readText(join(configDir, 'settings.json')),
    readText(join(cwd, '.claude', 'settings.json')),
    readText(join(cwd, '.claude', 'settings.local.json')),
  ])
  const files = { script: join(dir, 'statusline.sh'), userScript: join(dir, 'user-statusline.sh') }
  const relay = claudeStatusLineRelay(hookServer.usageEndpoint(sessionId), user, files)
  if (!relay) return
  writeFileSync(files.script, relay.script, 'utf8')
  if (relay.userScript) writeFileSync(files.userScript, relay.userScript, 'utf8')
  settings.statusLine = relay.statusLine
}

/** The app's Claude Code plugin with the guide to the `oyakata` command (see agentGuide.ts); null until written, or if it cannot be. */
let guidePluginDir: string | null = null

/**
 * The pointer to the `oyakata` command's guide for a Codex session, or null when it is not given:
 * the session has no `oyakata` command, or Codex's own settings (the user's, or the folder's) set
 * developer instructions, which the app's would take the place of.
 */
function codexGuidePointer(cwd: string): string | null {
  if (!cliBinDir) return null
  const home = process.env.CODEX_HOME || join(homedir(), '.codex')
  const files = [join(home, 'config.toml')]
  for (let dir = cwd, up = dirname(cwd); ; dir = up, up = dirname(up)) {
    files.push(join(dir, '.codex', 'config.toml'))
    if (up === dir) break
  }
  return files.some((f) => codexSetsDeveloperInstructions(readText(f) ?? '')) ? null : CODEX_GUIDE_POINTER
}

/**
 * A terminal agent's command, with the guide to the `oyakata` command for this session alone:
 * Claude Code loads the app's plugin with `--plugin-dir`; Codex gets the pointer with `-c`.
 * Nothing is written to their settings.
 */
function withAgentGuide(command: string, req: SpawnRequest): string {
  if (!command || !cliBinDir) return command
  if (req.vendor === 'claude' && guidePluginDir) return `${command} --plugin-dir ${quoteShellArg(guidePluginDir, process.platform)}`
  if (req.vendor === 'codex' && codexGuidePointer(req.cwd)) return `${command} -c ${quoteShellArg(codexGuideConfig(), process.platform)}`
  return command
}

/** Vendors whose status is estimated from terminal activity when there are no hooks. */
// Every agent but a plain shell: the ones known well get hooks, the others are told from the terminal.
const AGENT_VENDORS = new Set(VENDORS.filter((v) => v.id !== 'shell').map((v) => v.id as string))

/**
 * Adds status hooks to a vendor command and says where the status will come
 * from. Nothing is written to Claude Code's or Codex's config files:
 * - Claude Code: a settings file for this session, passed with `--settings`.
 * - Codex: `-c` overrides that point at a relay script for this session.
 * - Grok Build: none; its status is read from its record of the conversation (see grokWatch.ts).
 * Other vendors, and these two when their hooks cannot be set up, fall back
 * to activity-based status.
 */
function withStatusHooks(req: SpawnRequest): { command: string; statusSource: StatusSource; settingsFile?: string } {
  if (!req.command || !AGENT_VENDORS.has(req.vendor)) return { command: req.command, statusSource: 'none' }
  const fallback = { command: req.command, statusSource: 'activity' as const }
  const hookServer = hooks()
  if (!hookServer || process.env.OYAKATA_STATUS_SOURCE === 'activity') {
    // Without hooks, Claude Code still gets a settings file when fast mode is chosen.
    if (req.vendor === 'claude' && req.fastMode !== undefined) {
      const file = join(sessionHooksDir(req.sessionId), 'claude-settings.json')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify({ fastMode: req.fastMode }, null, 2), 'utf8')
      return { command: `${req.command} --settings ${quoteShellArg(file, process.platform)}`, statusSource: 'activity', settingsFile: file }
    }
    return fallback
  }
  const dir = sessionHooksDir(req.sessionId)
  const endpoint = hookServer.endpointFor(req.sessionId)
  const statusHooks = Boolean(req.stream) || savedSettings().agentStatusHooks !== false
  const statusSource = statusHooks ? 'hooks' : 'activity'
  if (req.vendor === 'claude') {
    const file = join(dir, 'claude-settings.json')
    mkdirSync(dir, { recursive: true })
    const settings: Record<string, unknown> = claudeHookSettings(endpoint, statusHooks)
    addUsageStatusLine(settings, dir, existsSync(req.cwd) ? req.cwd : homedir(), req.sessionId)
    // Settings passed with --settings hold for this session only; the user's own file is not touched.
    if (req.fastMode !== undefined) settings.fastMode = req.fastMode
    writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8')
    claudeSessions.add(req.sessionId)
    return { command: `${req.command} --settings ${quoteShellArg(file, process.platform)}`, statusSource, settingsFile: file }
  }
  if (req.vendor === 'codex') {
    const relay = codexHookRelay(endpoint, process.platform)
    const permission = codexPermissionRelay(endpoint, process.platform)
    const file = relay ? join(dir, relay.fileName) : null
    const permissionFile = permission ? join(dir, permission.fileName) : null
    const args = file && permissionFile ? codexHookArgs(file, process.platform, sha256Hex, permissionFile, statusHooks) : null
    if (!relay || !permission || !file || !permissionFile || !args) return fallback
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, relay.content, 'utf8')
    writeFileSync(permissionFile, permission.content, 'utf8')
    if (process.platform !== 'win32') {
      chmodSync(file, 0o755)
      chmodSync(permissionFile, 0o755)
    }
    codexSessions.add(req.sessionId)
    const quoted = args.map((a) => (a === '-c' ? a : quoteShellArg(a, process.platform)))
    return { command: [req.command, ...quoted].join(' '), statusSource }
  }
  // Grok Build: the activity estimate until its record says more (see grokWatch.ts).
  return fallback
}

/**
 * Takes away the Grok Build status hook files earlier versions placed in Grok's own settings
 * (`<GROK_HOME>/hooks`), and only those (see isOwnGrokHookFile): nothing of the app's goes there
 * any more. Only by an installed app, so a development build or a test leaves an installed one's
 * as they are until it is updated.
 */
/** Where what Grok Build's record says goes: where its hooks' events went (set once the app is ready). */
let grokHook: ((event: AgentEvent) => void) | null = null

/**
 * What Grok Build's record of a session's conversation said: told as its hooks' events were (the
 * windows hear it), and to the terminal's status, as a hook naming no session is (one naming its
 * session is taken to have reached the session host first).
 */
function grokRecordSaid(sessionId: string, hook: AgentHookEvent): void {
  grokHook?.({ ...hook, sessionId })
  ptys.get(sessionId)?.statusHook({ ...hook, sessionId: '' })
}

function removeOldGrokHooks(): void {
  if (!app.isPackaged || hiddenWindow) return
  const dir = join(process.env.GROK_HOME || join(homedir(), '.grok'), 'hooks')
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) if (isOwnGrokHookFile(name)) removeQuietly(join(dir, name))
}

function removeHookSettings(sessionId: string): void {
  removeQuietly(sessionHooksDir(sessionId))
}

/** Who follows a session's chat: a window's page, by its id. */
const chatKey = (pageId: number, sessionId: string): string => `${pageId}\n${sessionId}`

/** To every window's page. */
function send(channel: string, ...args: unknown[]): void {
  for (const w of openWindows()) w.win.webContents.send(channel, ...args)
}

/**
 * The pages attached to each terminal, in the order they came. A page can stop drawing output
 * without losing its place as owner, then request a replay before receiving live output again.
 */
type ViewerState = 'live' | 'replay' | 'parked'
const viewers = new Map<string, Map<number, ViewerState>>()

/** Each running terminal's size, as last set (see pty:resize). */
const terminalSizes = new Map<string, TerminalSize>()

/** A page draws a session's terminal: from now on (live), or anew from what it printed lately. */
function addViewer(sessionId: string, pageId: number, waiting: boolean): void {
  let pages = viewers.get(sessionId)
  if (!pages) viewers.set(sessionId, (pages = new Map()))
  const had = pages.has(pageId)
  pages.set(pageId, waiting ? 'replay' : 'live')
  if (!had) tellOwners()
}

/** A page went (reloaded, crashed, closed): it draws no terminal any more. */
function dropViewer(pageId: number): void {
  let changed = false
  for (const pages of viewers.values()) changed = pages.delete(pageId) || changed
  if (changed) tellOwners()
}

/** What a session's terminal printed: live, to the pages drawing it; again (lately), to those waiting for it. */
function terminalOutput(sessionId: string, data: string, again: boolean, size?: TerminalSize): void {
  const pages = viewers.get(sessionId)
  if (!pages) return
  if (again && size && !terminalSizes.has(sessionId)) terminalSizes.set(sessionId, size)
  const replaySize = again ? size ?? terminalSizes.get(sessionId) : undefined
  for (const [pageId, state] of pages) {
    if (state !== (again ? 'replay' : 'live')) continue
    const w = appWindows.get(pageId)
    if (!w || w.win.isDestroyed()) continue
    w.win.webContents.send('pty:data', sessionId, data, again, replaySize)
    if (again) pages.set(pageId, 'live')
  }
}

/**
 * Each page is told the sessions whose terminal it looks after: those it was the first to draw
 * (of the pages open). Only that page does what is done to a terminal unasked (typing a name
 * into the agent, starting it again once its folder is back), so two windows drawing it do not
 * both do it.
 */
function tellOwners(): void {
  const owned = new Map<number, string[]>()
  for (const [sessionId, pages] of viewers) {
    const first = [...pages.keys()].find((id) => !!appWindows.get(id) && !appWindows.get(id)!.win.isDestroyed())
    if (first !== undefined) owned.set(first, [...(owned.get(first) ?? []), sessionId])
  }
  for (const w of openWindows()) {
    const owns = (owned.get(w.pageId) ?? []).sort()
    if (owns.join('\n') === w.owns.join('\n')) continue
    w.owns = owns
    w.win.webContents.send('pty:owns', owns)
  }
}

/** Whether the person can see the window: shown, not minimized, and in front (a test run's hidden window counts). */
function inFront(w: BrowserWindow): boolean {
  return !w.isDestroyed() && w.isVisible() && !w.isMinimized() && (hiddenWindow || w.isFocused())
}

/** A detached terminal leaves a button in the opener's pane. An open chat still shows the session. */
function workbenchShowsSession(w: AppWindow, id: string): boolean {
  return w.shown.has(id) && (terminalWindows.get(id)?.opener !== w.pageId || w.chats.includes(id))
}

function readWorkbench(w: AppWindow): void {
  if (inFront(w.win)) seen([...w.shown].filter((id) => workbenchShowsSession(w, id)))
}

/** The sessions shown as chats in any window (Codex's prompts wait for a chat; see setChatsShown). */
function chatsShownChanged(): void {
  setChatsShown([...new Set([...openWindows().flatMap((w) => w.chats), ...[...phoneChats.values()].flat()])])
}

/** The sessions each phone shows as a chat now (see mobile.ts). */
const phoneChats = new Map<string, string[]>()

/** How long a phone's act may take before it counts as not done (or unsure, once its page took it). */
const PHONE_ACT_MS = 20_000
/**
 * What a phone asked to be done in a session's terminal (see MobileAct), and messages from other
 * sessions to type in (see sessionMail.ts), waiting for the page of the window that does it to
 * take it (phone:acts), each answered once (phone:act-done). Not taken within PHONE_ACT_MS (the
 * page still loading, say), one is taken back, never done later (see WindowActs).
 */
const phoneActs = new WindowActs<MobileAct | SessionMailAct | SessionCommandAct, MailNotNow>(PHONE_ACT_MS)
/**
 * How long a message given into Claude Code's turn under way may take: its window waits to see it
 * sent, a screen of Claude Code's own over its input box meanwhile, up to ten minutes (see
 * typeIntoTurn in the window's terminalPool.ts).
 */
const INTO_TURN_ACT_MS = 11 * 60_000

/**
 * The window whose page does a phone's act in a session's terminal: the one looking after it, else
 * the first open. With none (folded), one is made again, unseen.
 */
function windowForPhone(sessionId: string): AppWindow | null {
  const open = openWindows()
  const owner = open.find((w) => w.owns.includes(sessionId))
  if (owner ?? open[0]) return owner ?? open[0]!
  if (!app.isReady()) return null
  stopFolding()
  const away = keptWindowsAway()
  const made = away.length ? away.map((k) => createWindow(k.lastWorkbench ?? undefined, { place: k.place, entry: k }, true)) : [createWindow(undefined, undefined, true)]
  return windowOf(made[0]!.webContents) ?? null
}

/**
 * Does what a phone asked in a session's terminal, through a window's page; whether it was done.
 * A message from another session not typed in: `notTyped` hears why, as the page says.
 */
function phoneAct(sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct, notTyped?: (why: MailNotNow) => void): Promise<boolean> {
  return actInWindow(sessionId, act, PHONE_ACT_MS, notTyped).then((ok) => ok === true)
}

/**
 * The same, done, not done, or 'unsure': maybe done, never said so (a message typed into Claude
 * Code's input box as it works, never seen sent from there). Not taken by its page within the
 * usual time: not done (it is taken back, never to be done later). Taken, not answered within
 * `ms`: 'unsure'. Its page gone first: the same, at once.
 */
function actInWindow(sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct, ms: number, notTyped?: (why: MailNotNow) => void): Promise<boolean | 'unsure'> {
  const w = windowForPhone(sessionId)
  if (!w) return Promise.resolve(false)
  // A window not shown (closed to its icon, or made for this) is not folded while it does it, and
  // folds a while after.
  const unseen = !w.win.isVisible()
  if (unseen) stopFolding()
  const asked = phoneActs.ask(w.pageId, sessionId, act, ms).then(({ ok, why }) => {
    if (ok === false && why) notTyped?.(why)
    if (unseen && !w.win.isDestroyed() && !w.win.isVisible() && !phoneActs.size) foldLater()
    return ok
  })
  if (!w.win.webContents.isLoading()) w.win.webContents.send('phone:acts-waiting')
  return asked
}

// Scheduled tasks' runs, started by a window's page (see scheduledTasks.ts): queued for it to take
// (scheduled:starts), as a phone's acts are, with what to call once it has started the session.
const scheduledQueue = new Map<number, { n: number; task: ScheduledTask }[]>()
const scheduledDone = new Map<number, (result: ScheduledStart) => void>()
let scheduledStarts = 0
/** How long a page may take to start a run's session (a new worktree included). */
const SCHEDULED_START_MS = 90_000

/** Starts a scheduled task's run, through a window's page: one made again, unseen, if folded. */
function startScheduledRun(task: ScheduledTask): Promise<ScheduledStart> {
  const w = windowForPhone('')
  if (!w) return Promise.resolve({ ok: false, error: 'The app has no window to start it from yet' })
  const unseen = !w.win.isVisible()
  if (unseen) stopFolding()
  return new Promise((resolve) => {
    const n = ++scheduledStarts
    const done = (result: ScheduledStart) => {
      clearTimeout(timer)
      scheduledDone.delete(n)
      if (unseen && !w.win.isDestroyed() && !w.win.isVisible() && !scheduledDone.size && !phoneActs.size) foldLater()
      resolve(result)
    }
    const timer = setTimeout(() => done({ ok: false, error: 'The window did not start it in time' }), SCHEDULED_START_MS)
    scheduledDone.set(n, done)
    scheduledQueue.set(w.pageId, [...(scheduledQueue.get(w.pageId) ?? []), { n, task }])
    if (!w.win.webContents.isLoading()) w.win.webContents.send('scheduled:waiting')
  })
}

/**
 * What a subagent that just started was asked to do, from its record beside the conversation.
 * The record may be written a moment after the start, so it is looked for a few times.
 */
async function describeSubagent(sessionId: string, agentId: string, transcriptPath: string): Promise<void> {
  // Another computer's files are never looked at.
  const path = isAbsolute(transcriptPath) && !isNetworkPath(transcriptPath) ? subagentMetaPath(transcriptPath, agentId) : null
  if (!path) return
  for (const wait of [0, 500, 2000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    try {
      if ((await stat(path)).size > 64 * 1024) return
      const description = subagentDescription(await readFile(path, 'utf8'))
      if (description) return send('agent:child-described', sessionId, agentId, description)
    } catch {
      // Not written yet.
    }
  }
}

/** The variables the user set for an agent, checked again here: the page could send anything. */
function userEnv(env: unknown): Record<string, string> {
  if (!env || typeof env !== 'object') return {}
  const lines = Object.entries(env as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'string' && !/[\r\n]/.test(v) ? [`${k}=${v}`] : []))
  return parseEnvLines(lines.join('\n'))
}

/** The environment a session starts with: the app's own, plus the `oyakata` command when it is ready. */
function sessionEnvWithCli(sessionId: string): Record<string, string> {
  const env = sessionEnv(process.env)
  // Started from a session of another copy of the app: its command must not reach that copy.
  delete env[CLI_SESSION_VAR]
  delete env[CLI_URL_VAR]
  delete env[CLI_RUNTIME_VAR]
  const hookServer = hooks()
  if (!hookServer || !cliBinDir) return env
  return withCliEnv(env, { sessionId, url: hookServer.cliEndpoint(sessionId), runtime: process.execPath, binDir: cliBinDir, delimiter })
}

function copyToClipboard(text: string): void {
  // A test run must not replace what the user has on the clipboard (text, an image, files).
  if (hiddenWindow) (globalThis as { oyakataTestClipboard?: string }).oyakataTestClipboard = text
  else clipboard.writeText(text)
}

function registerIpc(): void {
  registerFileIpc(ipcMain)
  registerHtmlPreview(ipcMain)
  ipcMain.handle('app:info', (): AppInfo => ({ version: app.getVersion(), isDevBuild, defaultUpdateFolder: builtInUpdateFolder() }))
  ipcMain.handle('project:tools', (_e, folder: unknown) => projectTools(folder))
  ipcMain.handle('app:memory', () => {
    const workingSets = app.getAppMetrics().flatMap((metric) => metric.memory ? [metric.memory.workingSetSize] : [])
    return { freeBytes: freemem(), totalBytes: totalmem(),
      appWorkingSetBytes: workingSets.length ? workingSets.reduce((total, size) => total + size, 0) * 1024 : null }
  })
  ipcMain.handle('update:status', () => updateStatus())
  // The page asked first whether to stop working agents (see askToQuit).
  // Whether restarting to update cuts no session off: the session host runs apart from the app's files.
  ipcMain.handle('update:keepsSessions', () => sessionHostOutlivesUpdate())
  // Linux: the page draws the window's buttons (see createWindow); they press the ☰ menu's actions.
  ipcMain.handle('window:maximized', (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)
  ipcMain.on('editor:dirty', (e, dirty: boolean, saving: boolean) => {
    const entry = appWindows.get(e.sender.id)
    if (!entry) return
    entry.hasFileEdits = dirty === true
    if (saving === true) {
      if (!entry.fileSaves) {
        let finish!: () => void
        const done = new Promise<void>((resolve) => { finish = resolve })
        entry.fileSaves = { done, finish }
      }
      return
    }
    finishFileSaves(entry)
    if (!entry.hasFileEdits && !entry.win.isVisible() && closesToTray) foldLater()
  })
  ipcMain.on('update:restart', () => {
    if (!updateReady()) return
    quitAfterFileSaves(() => {
      // Before the sessions are let go: what is held for them waits for the new version.
      keepMailForNextStart()
      // The session host runs apart from the app's files: it stays, with its sessions, and the
      // new version takes them up. Otherwise it runs from the app's files, and ends before the
      // installer starts.
      if (sessionHostOutlivesUpdate()) {
        hostLeft = true
        void leaveSessionHost(UPDATE_HOST_WAIT_MS).then(() => restartToUpdate())
        return
      }
      void stopSessionHostAndWait(HOST_END_WAIT_MS).then(() => restartToUpdate())
    })
  })
  ipcMain.on('update:check', () => void checkForUpdates())
  ipcMain.on('update:folder', (_e, folder: unknown) => setUpdateFolder(cleanFolder(folder)))
  ipcMain.on('update:installOnQuit', (_e, on: unknown) => setInstallOnQuit(on !== false))
  ipcMain.on('awake:mode', (_e, mode: unknown) => setKeepAwakeMode(keepAwakeMode(parseSettings({ keepAwake: mode }))))
  ipcMain.handle('awake:status', () => keepAwakeStatus())
  // The guide to a first session: shown on the first run only, until seen (see firstRun.ts).
  ipcMain.handle('first-run:get', () => isFirstRun(app.getPath('userData'), statePath()))
  ipcMain.handle('first-run:seen', () => firstRunSeen(app.getPath('userData')))

  // The app's state is the main process's: read from its file once, kept here, and given to each
  // page as it loads (a page loaded again, or after its window was folded, gets it as it is now,
  // though it may not be written yet).
  ipcMain.handle('state:load', (e) => {
    const w = windowOf(e.sender)
    if (w) w.applied = 0
    return stateFor(w)
  })
  // A page changed it: its patch is applied, written a moment later, and passed on to the other pages.
  ipcMain.on('state:patch', (e, n: unknown, patch: unknown) => {
    const w = windowOf(e.sender)
    if (w && typeof n === 'number' && isStatePatch(patch)) takePatch(w, n, patch)
  })

  ipcMain.on('settings:remember-model', (e, vendor: unknown, model: unknown) => {
    if (!windowOf(e.sender) || typeof model !== 'string') return
    const agent = VENDORS.find((v) => v.id === vendor)
    const before = appState() as AppState | null
    if (!agent || !before) return
    const current = { ...before, settings: { ...before.settings, recentModels: savedSettings().recentModels } }
    const next = rememberModel(current, agent.id, model)
    if (next === current) return
    keepState(next)
    const patch: StatePatch = { set: { settings: next.settings } }
    for (const w of openWindows()) w.win.webContents.send('state:patched', patch, w.applied)
  })

  ipcMain.handle('dialog:pickFolder', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return null
    const result = await dialog.showOpenDialog(w, { properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  // The chat view follows the vendor's own conversation file, read only (an agent run over ACP: the
  // chat its messages make). Each window's page follows on its own, from where it got to: two
  // windows showing one chat each get all of it.
  ipcMain.handle('chat:watch', (e, sessionId: string, vendor: unknown, vendorSessionId: unknown, from: unknown, fromEnd: unknown) => {
    if (typeof sessionId !== 'string') return false
    const page = e.sender
    const send = (entries: ChatEntry[], reset: boolean, at: number, caughtUp = true, before?: number) => !page.isDestroyed() && page.send('chat:entries', sessionId, entries, reset, at, caughtUp, before)
    if (isAcpSession(sessionId) || (typeof vendor === 'string' && acpAgentArgs(vendor as VendorId) !== null)) return acpWatch(sessionId, String(page.id), send)
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return false
    const name = () => `"${parseState(appState())?.sessions.find((s) => s.id === sessionId)?.title ?? sessionId}"`
    return watchChat(chatKey(page.id, sessionId), vendor, vendorSessionId, send, typeof from === 'number' ? from : 0, () => sessionFolders.get(sessionId), name, fromEnd === true)
  })
  // What comes before the end of a long conversation a page was given (see watchChat's fromEnd).
  ipcMain.handle('chat:older', async (_e, vendor: unknown, vendorSessionId: unknown, before: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || typeof before !== 'number') return { entries: [], from: 0 }
    try {
      return await readOlderChat(vendor, vendorSessionId, before)
    } catch {
      return { entries: [], from: 0 }
    }
  })
  // A part of a conversation elsewhere than the chat has read (a match its find found there), and
  // what comes after the part read, towards its end.
  ipcMain.handle('chat:part', async (_e, vendor: unknown, vendorSessionId: unknown, at: unknown, newer: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || !Number.isSafeInteger(at) || (at as number) < 0) return null
    try {
      return await (newer === true ? readNewerChat(vendor, vendorSessionId, at as number) : readChatPart(vendor, vendorSessionId, at as number))
    } catch {
      return null
    }
  })
  // How long a long conversation's chat would be, turn by turn, for the parts it has not read.
  ipcMain.handle('chat:outline', async (_e, vendor: unknown, vendorSessionId: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return null
    try {
      return await outlineChat(vendor, vendorSessionId)
    } catch {
      return null
    }
  })
  // The chat's find, in the parts of a long conversation the chat has not read.
  ipcMain.handle('chat:find', async (e, sessionId: unknown, vendor: unknown, vendorSessionId: unknown, query: unknown, ranges: unknown) => {
    const range = (r: unknown): r is [number, number | null] =>
      Array.isArray(r) && r.length === 2 && Number.isSafeInteger(r[0]) && r[0] >= 0 && (r[1] === null || (Number.isSafeInteger(r[1]) && r[1] >= r[0]))
    if (
      typeof sessionId !== 'string' || (vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' ||
      typeof query !== 'string' || query.length > 1000 || !Array.isArray(ranges) || ranges.length > 64 || !ranges.every(range)
    ) return null
    try {
      return await findInChat(chatKey(e.sender.id, sessionId), vendor, vendorSessionId, query, ranges)
    } catch {
      return null
    }
  })
  ipcMain.on('chat:unwatch', (e, sessionId: string) => {
    unwatchChat(chatKey(e.sender.id, sessionId))
    acpUnwatch(sessionId, String(e.sender.id))
  })
  // A whole conversation, once, for handing it to another vendor.
  ipcMain.handle('agent:codex-info', (_e, vendorSessionId: unknown) => (typeof vendorSessionId === 'string' ? readCodexInfo(vendorSessionId) : null))
  // Old tool calls read again in full when the chat opens one (the page keeps them short).
  ipcMain.handle('chat:toolDetail', async (_e, vendor: unknown, vendorSessionId: unknown, toolIds: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string' || !Array.isArray(toolIds)) return []
    try {
      return await readToolDetail(vendor, vendorSessionId, toolIds.filter((id): id is string => typeof id === 'string'))
    } catch {
      return []
    }
  })
  ipcMain.handle('chat:read', async (_e, vendor: unknown, vendorSessionId: unknown) => {
    if ((vendor !== 'claude' && vendor !== 'codex') || typeof vendorSessionId !== 'string') return { entries: [], path: null }
    try {
      return await readConversation(vendor, vendorSessionId)
    } catch {
      return { entries: [], path: null }
    }
  })

  // The window frame, scroll bars and native menus follow the Theme setting.
  ipcMain.on('theme:set', (_e, theme: unknown) => {
    nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system'
  })

  // The app's own menu (the ☰ in the top bar) and its shortcuts.
  ipcMain.on('menu:action', (e, action: unknown) => runMenuAction(action, BrowserWindow.fromWebContents(e.sender)))
  // A workbench in a window of its own; one shown in a window already brings that window to the front.
  ipcMain.on('window:open', (_e, workbenchId: unknown) => {
    if (typeof workbenchId === 'string') openWorkbenchWindow(workbenchId)
  })
  ipcMain.handle('window:elsewhere', (e) => shownElsewhere(windowOf(e.sender)))
  // A phone's acts this page is to do (see phoneAct), taken once; and each done.
  ipcMain.handle('phone:acts', (e) => phoneActs.take(e.sender.id))
  ipcMain.on('phone:act-done', (_e, n: unknown, ok: unknown, why: unknown) => {
    if (typeof n === 'number') phoneActs.answer(n, ok === true || ok === 'unsure' ? ok : false, isMailNotNow(why) ? why : undefined)
  })
  // Scheduled tasks: their runs this page is to start, taken once; each started; and the tasks.
  ipcMain.handle('scheduled:starts', (e) => {
    const starts = scheduledQueue.get(e.sender.id) ?? []
    scheduledQueue.delete(e.sender.id)
    return starts
  })
  ipcMain.on('scheduled:started', (_e, n: unknown, result: unknown) => {
    const r = result as Partial<{ ok: boolean; sessionId: string; error: string }> | null
    if (typeof n !== 'number') return
    scheduledDone.get(n)?.(r?.ok === true && typeof r.sessionId === 'string' ? { ok: true, sessionId: r.sessionId } : { ok: false, error: typeof r?.error === 'string' ? r.error : 'It could not be started' })
  })
  ipcMain.handle('scheduled:list', () => scheduledTasks())
  ipcMain.handle('scheduled:save', (_e, task: unknown, editing?: unknown) => saveScheduledTask(task, editing === true))
  ipcMain.handle('scheduled:remove', (_e, id: unknown) => removeScheduledTask(id))
  ipcMain.handle('scheduled:run-now', (_e, id: unknown) => runScheduledTaskNow(id))
  // A test run looks at the tasks when it says, as if that much time had gone by (from the main
  // process, so it can while the window is folded).
  if (hiddenWindow) (globalThis as { oyakataLookAtScheduled?: (at: number) => Promise<void> }).oyakataLookAtScheduled = lookAtScheduledTasks
  // The phone's page (see mobile.ts): opened only when asked, on this computer only.
  ipcMain.handle('mobile:open', (_e, open: unknown) => (open === true ? startMobile(mobilePort()) : (stopMobile(), mobileStatus())))
  ipcMain.handle('mobile:status', () => mobileStatus())
  ipcMain.handle('mobile:tailscale', () => tailscaleState())
  ipcMain.handle('mobile:serve', (_e, on: unknown) => tailscaleServe(on === true))
  ipcMain.handle('mobile:pair', () => newPairing())
  ipcMain.handle('mobile:devices', () => mobileDevices())
  ipcMain.handle('mobile:remove-device', (_e, id: unknown) => {
    if (typeof id === 'string') removeMobileDevice(id)
  })
  // Every running session's status, for a page loading: those other windows draw show in its sidebar too.
  ipcMain.handle('agent:statuses', () => [...statuses].map(([id, s]) => [id, s.status]))
  ipcMain.handle('session:resources', async () => {
    const room = await readSystemRoom()
    return { room, processes: [...foundTerminalPids(), ...[...ptys].map(([id, terminal]) => ({ id, pid: terminal.pid }))] }
  })
  // A session to show where another window shows its workbench: that window comes to the front, and shows it.
  ipcMain.on('window:show-session', (_e, workbenchId: unknown, sessionId: unknown, highlight: unknown) => {
    const w = openWindows().find((o) => o.workbenchId === workbenchId)
    if (!w || typeof sessionId !== 'string') return
    showWindow(w.win)
    w.win.webContents.send('notify:clicked', sessionId, highlight === true)
  })
  // The page's language, for the few words the main process shows itself.
  ipcMain.on('language:set', (_e, language: unknown) => {
    uiLanguage = language === 'ja' ? 'ja' : 'en'
    setTrayWords(trayWords())
  })
  // The sessions whose agent is in the middle of a turn, written at once on every change, so
  // the list outlives a quit or a crash. The list found at start is what the window asks for.
  const workingFile = join(app.getPath('userData'), 'working-sessions.json')
  const workingAtStart = ((): string[] => {
    try {
      const list: unknown = JSON.parse(readFileSync(workingFile, 'utf8'))
      return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : []
    } catch {
      return []
    }
  })()
  ipcMain.handle('working:atStart', () => workingAtStart)
  // Whose turn it is to be asked to go on, for every window together (see goOnTurns.ts).
  ipcMain.handle('go-on:turn', (_e, sessionId: unknown, shown: unknown): boolean => typeof sessionId === 'string' && goOnTurn(sessionId, shown === true))
  // What the page shows (the sessions in its panes): those the person can see are read.
  ipcMain.on('attention:shown', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.shown = new Set(ids.slice(0, 256))
    readWorkbench(w)
  })
  // What a folded page kept of its view, for the page that loads next (once).
  ipcMain.handle('app:folded-view', () => {
    const view = foldedView
    foldedView = null
    return view
  })
  // A notification clicked while the window was folded: its session, for the page that loads.
  ipcMain.handle('notify:pending', () => {
    const id = clickedWhileFolded
    clickedWhileFolded = null
    return id
  })
  ipcMain.on('attention:set-unread', (_e, sessionId: unknown, on: unknown) => {
    if (typeof sessionId === 'string') setUnread(sessionId, on === true)
  })
  ipcMain.on('attention:clear-unread', (e) => {
    if (windowOf(e.sender)) clearUnread()
  })
  // A session finished or needs the user: the computer's own notification. Clicking it shows
  // the window and the session. A test run keeps them in the app instead.
  ipcMain.on('notify:show', (_e, note: unknown) => {
    const n = (note ?? {}) as { sessionId?: unknown; title?: unknown; body?: unknown }
    if (typeof n.sessionId !== 'string' || typeof n.title !== 'string') return
    showNotification({ sessionId: n.sessionId, title: n.title, body: typeof n.body === 'string' ? n.body : '' })
  })
  // How many sessions are unread: a number on the taskbar button (Windows), the Dock (macOS) or the launcher.
  ipcMain.on('badge:set', (_e, count: unknown, overlay: unknown, description: unknown) => {
    const n = typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.min(Math.floor(count), 999) : 0
    if (hiddenWindow) {
      ;(globalThis as { oyakataTestBadge?: number }).oyakataTestBadge = n
      return
    }
    if (process.platform === 'darwin') app.dock?.setBadge(n ? String(n) : '')
    else if (process.platform === 'win32') {
      const image = n && typeof overlay === 'string' && overlay.startsWith('data:image/png;base64,') ? nativeImage.createFromDataURL(overlay) : null
      badgeOverlay = { image, description: n && typeof description === 'string' ? description.slice(0, 100) : '' }
      for (const w of openWindows()) w.win.setOverlayIcon(badgeOverlay.image, badgeOverlay.description)
    } else app.setBadgeCount(n)
  })
  ipcMain.on('clipboard:write', (_e, text: unknown) => {
    if (typeof text === 'string') copyToClipboard(text)
  })
  // A file itself, to paste in the file manager (a test run leaves the clipboard as it is).
  ipcMain.handle('clipboard:file', async (_e, path: unknown) => {
    const r = await copyFileToClipboard(path, hiddenWindow)
    if (r.ok) return ''
    return r.reason === 'not-a-file' ? 'Only a file can be copied, not a folder.' : r.reason === 'unsupported' ? 'Copying a file needs wl-copy or xclip.' : 'The file could not be put on the clipboard.'
  })
  ipcMain.handle('attachment:save', (_e, data: unknown, mime: unknown) => saveAttachment(app.getPath('userData'), data, mime))
  ipcMain.handle('draft-attachments:list', (_e, id: unknown) => hasDraftSession(id) ? draftAttachments.list(id) : [])
  ipcMain.handle('draft-attachments:add', async (e, id: unknown, source: unknown) => {
    if (!hasDraftSession(id)) return null
    const attachment = await draftAttachments.add(id, source)
    if (attachment) draftAttachmentsChanged(id, e.sender.id)
    return attachment
  })
  ipcMain.handle('draft-attachments:remove', async (e, id: unknown, files: unknown) => {
    if (!hasDraftSession(id) || !Array.isArray(files) || files.length > 32 || files.some((file) => typeof file !== 'string')) return false
    try {
      await draftAttachments.remove(id, files)
      return true
    } finally {
      // Even after a partial removal, the remaining files are what all windows should show.
      draftAttachmentsChanged(id, e.sender.id)
    }
  })
  ipcMain.handle('draft-attachments:prepare', (_e, id: unknown, file: unknown) =>
    hasDraftSession(id) && typeof file === 'string' ? draftAttachments.prepare(id, file) : null)
  ipcMain.handle('draft-attachments:finish-send', (_e, id: unknown, files: unknown, sent: unknown) => {
    if (typeof id === 'string' && Array.isArray(files) && files.length <= 32 && files.every((file) => typeof file === 'string')) {
      // The session can have closed while its composer was sending.
      return draftAttachments.finishSend(id, files, sent === true)
    }
  })
  // A picture of a part of a page of the app's browser, saved as a pasted image is: where, or null.
  ipcMain.handle('browser:picture-part', async (_e, webContentsId: unknown, rect: unknown) => {
    const png = await picturePart(webContentsId, rect)
    return png ? saveAttachment(app.getPath('userData'), new Uint8Array(png), 'image/png') : null
  })
  ipcMain.handle('browser:downloads', (e, guestId: unknown) => browserDownloads(e.sender, guestId))
  ipcMain.handle('browser:download-action', (e, guestId: unknown, id: unknown, action: unknown) => actOnBrowserDownload(e.sender, guestId, id, action))
  ipcMain.handle('browser:clear-site-data', (e, guestId: unknown, origin: unknown, cookies: unknown) => clearBrowserSiteData(e.sender, guestId, origin, cookies))
  ipcMain.handle('browser:clear-cookies', (e) => e.senderFrame === e.sender.mainFrame && windowOf(e.sender) ? clearBrowserCookies() : 'failed')
  ipcMain.handle('attachment:preview', (_e, path: unknown) => (typeof path === 'string' ? imagePreview(path) : null))
  // Whether a file a terminal names is there, so only real files get a link. Folders do not count.
  ipcMain.handle('file:exists', async (_e, path: unknown, cwd: unknown) => {
    const full = sessionPath(path, cwd)
    if (!full) return false
    try {
      // Not the waiting kind: a slow disk must not stop the app.
      return (await stat(full)).isFile()
    } catch {
      return false
    }
  })
  // An image the chat names, to show in the app: a data URL, or null when it is not there,
  // not an image the app shows, or too large (it is then opened as any other file).
  ipcMain.handle('file:image', (_e, path: unknown, cwd: unknown) => {
    const full = sessionPath(path, cwd)
    return full ? imagePreview(full) : null
  })
  // What a session's folder has changed (see changes.ts). Only read.
  ipcMain.handle('changes:list', (_e, folder, scope, comparison) => branchChanges(folder, scope, comparison))
  ipcMain.handle('changes:branches', (_e, folder) => comparisonBranches(folder))
  ipcMain.handle('changes:commits', (_e, folder) => comparisonCommits(folder))
  ipcMain.handle('changes:publish-state', (_e, folder) => changesPublishState(folder))
  ipcMain.handle('changes:commit', (_e, folder, revision, message) => commitStagedChanges(folder, revision, message))
  ipcMain.handle('changes:push', (_e, folder, revision) => pushChangesBranch(folder, revision))
  ipcMain.handle('changes:preview-pr', (_e, folder, revision) => previewChangesPullRequest(folder, revision))
  ipcMain.handle('changes:create-pr', (_e, folder, revision, draft) => publishChangesPullRequest(folder, revision, draft))
  ipcMain.handle('changes:discard', (_e, folder, path, untracked) => discardChangeFile(folder, path, untracked))
  ipcMain.handle('changes:operation', (_e, folder) => gitOperation(folder))
  ipcMain.handle('changes:abort', (_e, folder, kind, token) => abortGitOperation(folder, kind, token))
  ipcMain.handle('changes:stage', (_e, folder, stage, path, oldPath) => stageChangeFile(folder, stage, path, oldPath))
  ipcMain.handle('changes:stage-hunk', (_e, folder, scope, path, revision, hunk) => stageDiffHunk(folder, scope, path, revision, hunk))
  ipcMain.handle('changes:images', (_e, folder, group, path, oldPath, scope, comparison) => changeImages(folder, group, path, oldPath, scope, comparison))
  ipcMain.handle('changes:conflict', (_e, folder, path) => changeConflict(folder, path))
  ipcMain.handle('changes:diff', (_e, folder, group, path, oldPath, scope, comparison, context) => changeDiff(folder, group, path, oldPath ?? undefined, scope, comparison, context))
  // The pull requests of the sessions' branches (see pullRequests.ts). The page opened is the
  // one the app looked up itself, never an address from the page.
  ipcMain.handle('pr:list', (_e, roots: unknown) => pullRequestsOf(Array.isArray(roots) ? roots : []))
  // The checks (CI) of sessions' pull requests, and the message asking an agent to fix the failing ones.
  ipcMain.handle('pr:checks', (_e, items: unknown) => pullRequestChecks(items))
  ipcMain.handle('pr:review-comments', (_e, root, number) => listPullRequestReviewComments(root, number))
  ipcMain.handle('pr:review-actor', (_e, root, number) => pullRequestReviewActor(root, number))
  ipcMain.handle('pr:review-write', (_e, root, number, request) => writePullRequestReviewComment(root, number, request))
  ipcMain.handle('pr:activity', (_e, root: unknown, number: unknown) => pullRequestActivity(root, number))
  ipcMain.handle('pr:state', (_e, root, branch, confirmedUrl, state) => changePullRequestState(root, branch, confirmedUrl, state))
  ipcMain.handle('github:issues', (_e, folder) => githubIssues(folder))
  ipcMain.handle('github:budget', () => githubBudget())
  ipcMain.handle('pr:check-log', (_e, root, number, link) => pullRequestCheckLog(root, number, link))
  ipcMain.handle('pr:fix-checks', (_e, root: unknown, number: unknown) => fixChecksText(root, number))
  ipcMain.handle('pr:open', (_e, root: unknown, branch: unknown) => {
    const page = pullRequestPage(root, branch)
    if (!page) return false
    void openUrl(page)
    return true
  })
  // Worktrees for sessions (see worktrees.ts).
  ipcMain.handle('worktree:root', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? repositoryRoot(folder) : null))
  ipcMain.handle('preview:configurations', async (_event, folder: unknown) => {
    if (typeof folder !== 'string') return { entries: [] }
    try {
      return { entries: await projectPreviews(await previewProjectRoot(folder)) }
    } catch {
      return { entries: [], invalid: true }
    }
  })
  const preferredWorktreeBase = (root: string) => repositoryPreference(parseState(appState())?.settings, root, process.platform)?.base
  ipcMain.handle('worktree:create', async (_e, folder: unknown, options: unknown) => {
    if (typeof folder !== 'string' || !isAbsolute(folder)) return { ok: false, error: 'No folder' }
    const chosen = worktreeOptionsFrom(options)
    if (chosen.pullRequest === undefined) return createWorktree(folder, chosen, preferredWorktreeBase)
    // On a pull request's branch: looked up here again, as GitHub has it now (the page's copy is not trusted).
    const found = await viewPullRequest(folder, chosen.pullRequest)
    return found.ok ? createWorktreeForPullRequest(folder, found.pullRequest, chosen) : found
  })
  ipcMain.handle('worktree:list', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? listWorktrees(folder) : null))
  ipcMain.handle('worktree:from', (_e, folder: unknown) =>
    typeof folder === 'string' && isAbsolute(folder) ? startingPoints(folder, preferredWorktreeBase) : null,
  )
  // A pull request named by a number, its page or `gh pr checkout`: as GitHub has it, to show before a worktree is made on it.
  ipcMain.handle('worktree:pull-request', (_e, folder: unknown, text: unknown) => viewPullRequest(folder, text))
  // Past conversations of the agents, from their own files (the History tab, the jump palette).
  ipcMain.handle('history:list', (_e, limit: unknown, fresh: unknown, vendors: unknown) => listPastConversations(limit, fresh, vendors))
  ipcMain.handle('history:details', (_e, file: unknown, vendor: unknown) => pastConversationDetails(file, vendor))
  ipcMain.handle('history:launchParent', (_e, vendorSessionId: unknown) => launchParentOf(vendorSessionId))
  ipcMain.handle('history:transcript', (_e, file: unknown, vendor: unknown) => pastTranscript(file, vendor))
  ipcMain.handle('worktree:of', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? worktreeOf(folder) : null))
  ipcMain.handle('folder:head', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) && !isNetworkPath(folder) ? gitHead(folder) : null))
  ipcMain.handle('folder:missing', (_e, folders: unknown) =>
    Array.isArray(folders) ? missingFolders(folders.filter((f): f is string => typeof f === 'string' && isAbsolute(f)).slice(0, 500)) : [],
  )
  // Only a worktree of the app's own, in the repository's worktree folder, on a branch of the app's own.
  const sessionWorktree = madeWorktree
  const cleanupCandidates = () => {
    const state = parseState(appState(), { drafts: true })
    if (!state) return []
    const byId = new Map(state.sessions.map((s) => [s.id, s]))
    return archivedWorktreesToRemove(state, Date.now()).flatMap(({ sessionId, root, path, branch }) => {
      const session = byId.get(sessionId)
      if (!session || ptys.has(sessionId) || starting.has(sessionId) || ending.has(sessionId) || foundTerminal(sessionId) ||
          !worktreeToDelete(state.sessions, session) || !sessionWorktree(root, path, branch)) return []
      return [{ id: sessionId, title: session.title, root, path, branch }]
    })
  }
  ipcMain.handle('worktree:cleanup-preview', async () => {
    const found = []
    for (const tree of cleanupCandidates()) {
      const head = await cleanArchivedWorktreeHead(tree)
      if (head) found.push({ id: tree.id, title: tree.title, branch: tree.branch, path: tree.path, head })
    }
    return found
  })
  ipcMain.handle('worktree:cleanup', async (_e, id: unknown, head: unknown) => {
    if (typeof id !== 'string' || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return false
    const tree = cleanupCandidates().find((candidate) => candidate.id === id)
    return tree ? cleanArchivedWorktree(tree, head, () => cleanupCandidates().some((candidate) =>
      candidate.id === id && candidate.root === tree.root && candidate.path === tree.path && candidate.branch === tree.branch,
    )) : false
  })
  ipcMain.handle('worktree:has-changes', (_e, root: unknown, path: unknown) => {
    if (typeof root !== 'string' || typeof path !== 'string' || !isAbsolute(root) || !isAbsolute(path) ||
      isNetworkPath(root) || isNetworkPath(path)) return false
    return worktreeHasChanges(root, path)
  })
  ipcMain.handle('worktree:state', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeState(tree.root, tree.path, tree.branch) : { changes: [], ignored: [], unmerged: null }
  })
  // A session's worktree taken away outside the app, made again where it was: only one a session has.
  ipcMain.handle('worktree:again', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = parseState(appState())?.sessions.find((s) => s.worktree && s.worktree.root === root && s.worktree.path === path && s.worktree.branch === branch)?.worktree
    return tree ? makeWorktreeAgain(tree.root, tree.path, tree.branch) : { ok: false, error: 'Not a worktree of a session.' }
  })
  ipcMain.handle('worktree:remove', (_e, root: unknown, path: unknown, branch: unknown, options: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    if (!tree) return { ok: false, reason: 'error', error: 'Not a worktree of a session' }
    const o = (options ?? {}) as { discardChanges?: unknown; dropBranch?: unknown }
    // A branch that was there before its worktree is never deleted, whatever the page asks.
    return removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: o.discardChanges === true, dropBranch: o.dropBranch === true, keepBranch: tree.keepBranch === true })
  })
  // Opens a file a session names (a file the chat lists, a link in a terminal) in the app the
  // system has for it. A file that would run when opened (a program, a script, a shortcut) is
  // only shown in its folder: a link in a program's output must never start a program.
  // Returns why it could not, or '' when it did.
  // An image a tool gave, in the program the system picks (to save it, edit it, zoom in).
  ipcMain.handle('chat-image:open', async (_e, address: unknown) => {
    const file = chatImageFile(address)
    return file ? openLocalPath(file, { path: file, how: 'opened' }) : 'Not an image of the chat'
  })
  // The code editors installed here, to open a file or a session's folder in.
  ipcMain.handle('editors:list', () => installedEditors(hiddenWindow).map(({ id, label }) => ({ id, label })))
  ipcMain.handle('file:pdf', (_e, path: unknown, cwd: unknown) => sessionPdfUrl(sessionPath(path, cwd)))
  ipcMain.handle('file:chat-editor-path', (_e, path: unknown, cwd: unknown) => chatEditorPath(sessionPath(path, cwd), cwd))
  ipcMain.handle('file:open', async (_e, path: unknown, cwd: unknown, how: unknown) => {
    const full = sessionPath(path, cwd)
    if (!full) return 'No file'
    let found: Stats
    try {
      found = await stat(full)
    } catch {
      return 'The file is not there'
    }
    // An editor: `editor` is VS Code, `editor:<id>` one of the others (see editors.ts).
    const editor = how === 'editor' ? editorById('vscode') : typeof how === 'string' && how.startsWith('editor:') ? editorById(how.slice(7)) : undefined
    if (how === 'reveal' || editor) {
      if (!editor) {
        revealPath(full)
        return ''
      }
      return openUrl(editorUrl(editor, full), { path: full, how: `opened in ${editor.label}` }).then(
        () => '',
        () => `${editor.label} could not be opened`,
      )
    }
    const onlyShow = found.isFile() && localFileRunsWhenOpened(full, found.mode)
    if (onlyShow) {
      revealPath(full)
      return ''
    }
    return openLocalPath(full, { path: full, how: 'opened' })
  })
  ipcMain.handle('dialog:pickFiles', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return []
    const result = await dialog.showOpenDialog(w, { properties: ['openFile', 'multiSelections'] })
    return result.canceled ? [] : result.filePaths
  })
  // The chat box's pickers: an agent's commands and skills on disk, and a folder's files.
  ipcMain.handle('composer:commands', (_e, vendor: unknown, cwd: unknown) =>
    typeof vendor === 'string' && typeof cwd === 'string' ? discoveredCommands(vendor, cwd) : [],
  )
  ipcMain.handle('composer:files', (_e, cwd: unknown) => (typeof cwd === 'string' ? folderFiles(cwd) : []))
  ipcMain.handle('files:find-contents', (_e, folder: unknown, query: unknown) => findFileContents(folder, query))
  ipcMain.handle('agent:messageName', (_e, vendorSessionId: unknown) =>
    typeof vendorSessionId === 'string' ? claudeMessageName(vendorSessionId) : null,
  )

  ipcMain.handle('usage:read', (e, commands: unknown, force: unknown, refreshAgy: unknown) => {
    const clean: Partial<Record<VendorId, string>> = {}
    if (commands && typeof commands === 'object') {
      for (const [vendor, command] of Object.entries(commands)) {
        const c = cleanCommand(command)
        if (c) clean[vendor as VendorId] = c
      }
    }
    const window = appWindows.get(e.sender.id)
    return readUsage(clean, force === true, () => !!window && inFront(window.win), refreshAgy === true)
  })

  // Which of the other agents' programs are here, all looked for at once.
  ipcMain.handle('agent:find', (_e, commands: unknown, force: unknown) => findCommands(Array.isArray(commands) ? commands.slice(0, 64) : [], force === true))
  ipcMain.handle('shell:wsl-available', () => hasWindowsWslShell())
  ipcMain.handle('shell:git-bash-path', () => findGitBash())
  ipcMain.handle('agent:check', (_e, vendor: VendorId, command: unknown, force: boolean, cwd: unknown, light: unknown) => {
    if (!hasLaunchOptions(vendor)) return { vendor, command: '', installed: null, signIn: 'unknown', models: [], defaults: {} }
    const folder = typeof cwd === 'string' && isAbsolute(cwd) ? cwd : undefined
    return checkAgent(vendor, cleanCommand(command) ?? '', force, folder, light === true)
  })
  ipcMain.handle('agent:default-permission', (_e, vendor: VendorId, cwd: unknown) =>
    hasLaunchOptions(vendor) && typeof cwd === 'string' && isAbsolute(cwd) ? defaultPermission(vendor, cwd) : {},
  )

  ipcMain.handle('codex:worktree-plan', (_e, id: unknown, target: unknown) => {
    if (typeof id !== 'string' || typeof target !== 'string' || !isAbsolute(target) || isNetworkPath(target)) return null
    const session = handoffSession(id)
    return session ? codexWorktreePlan(session.cwd, target) : null
  })

  ipcMain.handle('codex:move-worktree', (_e, id: unknown, target: unknown, revision: unknown): CodexWorktreeResult | Promise<CodexWorktreeResult> => {
    if (typeof id !== 'string' || typeof target !== 'string' || !isAbsolute(target) || isNetworkPath(target) || typeof revision !== 'string') {
      return { ok: false, error: 'The worktree could not be verified.' }
    }
    if (movingCodex.has(id)) return { ok: false, error: 'This conversation is already moving.' }
    const moving = moveCodexWorktree(id, target, revision).finally(() => movingCodex.delete(id))
    movingCodex.set(id, moving)
    return moving
  })

  function handoffSession(id: string): (Session & { vendorSessionId: string }) | null {
    const session = parseState(appState())?.sessions.find((s) => s.id === id)
    if (!session || !usesCodexAppServer(session) || session.draft || session.archived || !isValidVendorSessionId(session.vendorSessionId)) return null
    return { ...session, vendorSessionId: session.vendorSessionId! }
  }

  async function moveCodexWorktree(id: string, target: string, revision: string): Promise<CodexWorktreeResult> {
    const original = handoffSession(id)
    if (!original) return { ok: false, error: 'This conversation is no longer available.' }
    const stopCount = stops.get(id)
    const stillThere = () => {
      const current = handoffSession(id)
      return current?.vendorSessionId === original.vendorSessionId && current.cwd === original.cwd && stops.get(id) === stopCount ? current : null
    }
    const plan = await codexWorktreePlan(original.cwd, target)
    if (!plan || plan.blocked || plan.revision !== revision || !stillThere()) return { ok: false, error: 'The work areas changed. Review them again before moving.' }
    const oldProcess = ptys.get(id)
    const runningIn = sessionFolders.get(id)
    const busy = () => {
      const status = statuses.get(id)?.status
      return status === 'working' || status === 'needs-approval' || pendingApprovals().some((p) => p.sessionId === id)
    }
    if (!oldProcess || !runningIn || !sameFolder(runningIn, original.cwd) || busy() ||
        !(await codexServerIdle(id, original.vendorSessionId, original.cwd)) || ptys.get(id) !== oldProcess || !stillThere() || busy()) {
      return { ok: false, error: 'Wait for Codex to finish and try again.' }
    }
    const session = stillThere()!
    if (!(await stopCodexProcess(oldProcess))) return { ok: false, error: 'Codex did not stop in the original folder.' }
    if (!stillThere()) return { ok: false, error: 'This conversation is no longer available.' }

    unconfirmedCodex.add(id)
    const resumed = await resumeForHandoff(session, plan.to.cwd)
    const checked = resumed.ok ? await codexWorktreePlan(original.cwd, target) : null
    const current = stillThere()
    if (resumed.ok && checked?.revision === revision && current && ptys.has(id) &&
        sameLaunchOptions(startLaunchOptions(current), startLaunchOptions(session))) {
      const toLocal = sameFolder(plan.root, plan.to.path)
      const patch: StatePatch = { sessions: { change: [{
        id,
        set: { cwd: plan.to.cwd, ...(!toLocal ? { existingWorktree: { root: plan.root, path: plan.to.path, branch: plan.to.branch ?? '' } } : {}) },
        unset: ['worktree', 'worktreeOnBranch', ...(toLocal ? ['existingWorktree'] : [])],
      }] } }
      keepState(applyStatePatch(appState(), patch))
      for (const w of openWindows()) w.win.webContents.send('state:patched', patch, w.applied)
      unconfirmedCodex.delete(id)
      return { ok: true }
    }

    const failedProcess = ptys.get(id)
    if (failedProcess && !(await stopCodexProcess(failedProcess))) {
      return { ok: false, error: 'Codex did not stop in the destination folder.' }
    }
    const restore = stillThere()
    if (!restore) return { ok: false, error: 'This conversation is no longer available.' }
    const restored = await resumeForHandoff(restore, restore.cwd)
    if (!restored.ok) {
      const failed = ptys.get(id)
      if (failed) await stopCodexProcess(failed)
      return { ok: false, error: 'Could not reopen the original conversation. Start it again from the same tab.' }
    }
    unconfirmedCodex.delete(id)
    return { ok: false, error: 'The move failed. The conversation reopened in its original folder.' }
  }

  function stopCodexProcess(p: Terminal): Promise<boolean> {
    return new Promise((done) => {
      const timer = setTimeout(() => done(false), 5000)
      p.onExit(() => {
        clearTimeout(timer)
        done(true)
      })
      p.kill()
    })
  }

  async function resumeForHandoff(session: Session, cwd: string): Promise<SpawnReply> {
    let finish!: (error?: string) => void
    const ready = new Promise<string | undefined>((resolve) => { finish = resolve })
    const settings = savedSettings()
    const started = await startCodexServer({
      sessionId: session.id,
      vendor: 'codex',
      cwd,
      cols: 0,
      rows: 0,
      command: vendorCommand(settings, 'codex'),
      env: vendorEnv(settings, 'codex'),
      stream: { resume: session.vendorSessionId, options: startLaunchOptions(session) },
    }, finish)
    if (!started.ok) return started
    const timer = setTimeout(() => finish('Codex did not reopen the conversation.'), 15_000)
    const error = await ready
    clearTimeout(timer)
    return error ? { ok: false, error } : started
  }

  ipcMain.handle('pty:spawn', (e, req: SpawnRequest): SpawnReply | Promise<SpawnReply> => {
    const moving = movingCodex.get(req.sessionId)
    if (moving) {
      addViewer(req.sessionId, e.sender.id, false)
      return moving.then(() => ptys.has(req.sessionId) && !unconfirmedCodex.has(req.sessionId) ? { ok: true, statusSource: 'hooks' } : { ok: false, error: 'The conversation is not running.' })
    }
    const running = ptys.get(req.sessionId)
    if (running) {
      if (unconfirmedCodex.has(req.sessionId)) return { ok: false, error: 'Restart the conversation from its original tab.' }
      // A page that draws it anew (loaded again, a window opened again after it was folded, or
      // another window): what it printed lately comes again to that page alone, and its status.
      addViewer(req.sessionId, e.sender.id, running.replay())
      const status = statuses.get(req.sessionId)
      if (status) send('agent:status', req.sessionId, status.status, status.source)
      return { ok: true, statusSource: statusSources.get(req.sessionId) ?? 'none' }
    }
    // Asked again while it starts (by this page, or another): the same start.
    const pending = starting.get(req.sessionId)
    if (pending) {
      addViewer(req.sessionId, e.sender.id, false)
      return pending
    }
    // Taken up from the session host, it is drawn from what it printed lately.
    addViewer(req.sessionId, e.sender.id, !!req.adopt)
    const start = (): Promise<SpawnReply> => (req.adopt ? adoptSession(req) : req.stream ? startStream(req) : startTerminal(req))
    // Its last run told to stop and not ended yet: started once that has, never beside it (its
    // files may be being put back meanwhile).
    const last = req.adopt ? undefined : ending.get(req.sessionId)
    // Stopped while it waits: not started at all.
    const stopsAt = stops.get(req.sessionId) ?? 0
    const ended = last && Promise.race([last.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), 10_000))])
    const afterWait = (ok: boolean): Promise<SpawnReply> | SpawnReply =>
      (stops.get(req.sessionId) ?? 0) !== stopsAt
        ? { ok: false, error: 'Stopped before it started.' }
        : ok
          ? start()
          : { ok: false, error: 'Its last run has not ended yet. Try again in a moment.' }
    const started = (ended ? ended.then(afterWait) : start()).finally(() => starting.delete(req.sessionId))
    // Grok Build in a terminal: its status from its record of the conversation, as it grows.
    if (req.vendor === 'grok' && !req.stream && req.conversationId) {
      const conversation = req.conversationId
      void started.then((r) => {
        if (r.ok && ptys.has(req.sessionId)) watchGrokConversation(req.sessionId, conversation, (hook) => grokRecordSaid(req.sessionId, hook))
      })
    }
    starting.set(req.sessionId, started)
    return started
  })
  ipcMain.on('pty:release-view', (e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const pages = viewers.get(sessionId)
    if (pages?.has(e.sender.id)) pages.set(e.sender.id, 'parked')
  })
  ipcMain.on('pty:restore-view', (e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const pages = viewers.get(sessionId)
    if (pages?.get(e.sender.id) !== 'parked') return
    pages.set(e.sender.id, 'replay')
    if (!ptys.get(sessionId)?.replay(true)) {
      // An exit and its last output may already be on the way to the page.
      pages.set(e.sender.id, 'live')
      e.sender.send('pty:data', sessionId, '', true)
    }
  })
  // Running already (in the session host since the app last ran, or started by another window):
  // taken up as it runs.
  ipcMain.handle('host:adoptable', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? ptys.has(sessionId) || starting.has(sessionId) || adoptable(sessionId) : false))
  // For a session's status: a shared hook the page matched to the session (Grok Build's names
  // none), and a permission prompt answered from the page.
  ipcMain.on('agent:status-hook', (_e, sessionId: unknown, event: unknown) => {
    const e = event as Partial<AgentEvent> | null
    if (typeof sessionId !== 'string' || !e || typeof e !== 'object' || typeof e.name !== 'string') return
    ptys.get(sessionId)?.statusHook({ ...(e as AgentEvent), sessionId: '' })
  })
  ipcMain.on('agent:approval-answered', (_e, sessionId: unknown) => {
    if (typeof sessionId === 'string') ptys.get(sessionId)?.approvalAnswered()
  })
  ipcMain.on('host:keep-only', (_e, ids: unknown) => {
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) void keepOnlySessions(ids)
  })

  /** Takes up the terminal a session host left running for the session, as it runs. */
  async function adoptSession(req: SpawnRequest): Promise<SpawnReply> {
    const stopped = stops.get(req.sessionId) ?? 0
    // Its hooks post to the session host's endpoint, which outlived the app: they reach it still.
    const viaHost = !!hostHookKeys() && process.env.OYAKATA_STATUS_SOURCE !== 'activity'
    const fallbackSource: StatusSource = !AGENT_VENDORS.has(req.vendor) ? 'none' : viaHost && (req.vendor === 'claude' || req.vendor === 'codex') ? 'hooks' : 'activity'
    const got = await adoptTerminal(req.sessionId, fallbackSource)
    if (!got) return { ok: false, error: 'The session is not running any more' }
    const statusSource = got.source
    if (req.stream && req.vendor === 'codex' && (!got.cwd || !sameFolder(got.cwd, req.cwd))) {
      await stopCodexProcess(got.terminal)
      return { ok: false, error: 'The saved conversation is in a different folder' }
    }
    if ((stops.get(req.sessionId) ?? 0) !== stopped) {
      got.terminal.kill()
      return { ok: false, error: 'Stopped before it started' }
    }
    // An ACP agent is not taken up halfway (what was asked and said before is not known here):
    // it is ended, and the session starts again, loading its conversation, which replays it.
    if (req.stream && acpAgentArgs(req.vendor)) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 5000)
        got.terminal.onExit(() => {
          clearTimeout(timer)
          done()
        })
        got.terminal.kill()
      })
      return { ok: false, error: 'Started again' }
    }
    if (viaHost && req.vendor === 'claude') claudeSessions.add(req.sessionId)
    if (viaHost && req.vendor === 'codex') codexSessions.add(req.sessionId)
    runTerminal(req, got.terminal, statusSource)
    if (got.agentEnded && !req.stream) endedAgents.add(req.sessionId)
    return { ok: true, statusSource }
  }

  /** Starts a session's terminal (see sessionHost.ts). */
  async function startTerminal(req: SpawnRequest): Promise<SpawnReply> {
    // A session runs in its folder or not at all: never in another one (the home folder), where
    // its agent would work on other files. Its pane says why, and offers to choose the folder.
    if (!req.cwd || !existsSync(req.cwd)) return { ok: false, error: `The folder is not there: ${req.cwd}` }
    const cwd = req.cwd
    // Its settings files are written once the old ones have been cleared away, with the addresses
    // of the hooks' endpoint (the session host's, or the app's own).
    await oldSettingsCleared
    const { command: hooked, statusSource } = withStatusHooks(req)
    const command = withAgentGuide(hooked, req)
    // The user's own variables for this agent, under the app's (its command, the terminal's).
    const env = { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId), ...terminalEnv(app.getVersion()) }
    const stopped = stops.get(req.sessionId) ?? 0
    if (req.vendor === 'shell' && req.worktreeSetup) {
      const made = await worktreeForSetup(cwd, req.worktreeSetup)
      if (made) {
        env.OYAKATA_ROOT_PATH = made.root
        env.OYAKATA_WORKTREE_PATH = made.path
        env.OYAKATA_WORKTREE_NAME = basename(made.path)
      }
    }
    let reservation: Awaited<ReturnType<typeof reservePreviewPort>> | undefined
    try {
      let launchCwd = cwd
      let launch: { file: string; args: string[] } | undefined
      if (req.vendor === 'shell' && typeof req.projectPreview === 'string') {
        const preview = await projectPreviewLaunch(await previewProjectRoot(cwd), req.projectPreview)
        launchCwd = preview.cwd
        Object.assign(env, preview.env)
        const executable = /[\\/]/.test(preview.executable) ? resolve(launchCwd, preview.executable) : preview.executable
        launch = wordsCommand([executable, ...preview.args], { ...process.env, ...env })
        reservation = await reservePreviewPort(preview.port, preview.autoPort)
        env.PORT = String(reservation.port)
        if ((stops.get(req.sessionId) ?? 0) !== stopped) {
          reservation.release()
          return { ok: false, error: 'Stopped before it started' }
        }
      }
      const direct = req.vendor === 'shell' ? null : await withoutShell(command, env)
      const { file, args } = launch ?? direct ?? shellFor(command, req.vendor === 'shell' ? req.shell : undefined)
      const p = await spawnTerminal(req.sessionId, {
        file,
        args,
        cols: Math.max(req.cols, 2),
        rows: Math.max(req.rows, 2),
        cwd: launchCwd,
        env,
        statusSource,
        ...(direct ? { then: direct.then } : {}),
      })
      if (reservation) p.onExit(reservation.release)
      // Stopped while it started: it does not run.
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, statusSource)
      if (req.vendor === 'codex' && req.findVendorSession) {
        watchCodexSession(
          req.sessionId,
          { cwd, startedAt: Date.now(), taken: req.takenVendorSessionIds ?? [] },
          (vendorSessionId) => send('agent:vendor-session', req.sessionId, vendorSessionId),
        )
      }
      return { ok: true, statusSource, ...(reservation ? { previewUrl: `http://localhost:${reservation.port}` } : {}) }
    } catch (err) {
      reservation?.release()
      removeHookSettings(req.sessionId)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a Claude Code session in its stream mode (see claudeStreamSessions.ts): `claude -p` as
   * a pipe in the session host, with the same hooks as in a terminal, and no shell in between.
   */
  async function startStream(req: SpawnRequest): Promise<SpawnReply> {
    if (!req.cwd || !existsSync(req.cwd)) return { ok: false, error: `The folder is not there: ${req.cwd}` }
    if (!req.stream) return { ok: false, error: 'Not started as a chat' }
    if (req.vendor === 'codex') return startCodexServer(req)
    if (acpAgentArgs(req.vendor)) return startAcp(req)
    if (req.vendor !== 'claude') return { ok: false, error: 'This agent does not run as a chat' }
    // Run as `claude -p`, Claude Code asks nothing before the folder's hooks and MCP servers run.
    // So the folder is asked about first: it starts once Claude Code's own record (only read) or
    // the user here says it is trusted.
    // Checks start chats in folders they just made: they set OYAKATA_TRUST_ALL_FOLDERS (testData.mjs).
    if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !req.folderTrusted && !claudeTrustsFolder(readText(join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json')) ?? undefined, req.cwd)) {
      return { ok: false, error: FOLDER_NOT_TRUSTED }
    }
    await oldSettingsCleared
    const base = req.command.trim() || 'claude'
    const { statusSource, settingsFile } = withStatusHooks({ ...req, command: base })
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId) }
    const stopped = stops.get(req.sessionId) ?? 0
    try {
      const { file, args } = pipeCommand(base, env)
      // Its thoughts written out where it can (an older Claude Code refuses the option). Only
      // Claude Code itself is asked: a command of the user's own runs only as the session.
      const showThinking = isClaudeProgram(base) && claudeShowsThinking(await claudeVersion(file, args, env, req.cwd))
      const p = await spawnPipe(req.sessionId, {
        file,
        args: [...args, ...claudeStreamArgs({ ...req.stream, ...(settingsFile ? { settingsFile } : {}), ...(guidePluginDir && cliBinDir ? { pluginDir: guidePluginDir } : {}), showThinking })],
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        // Its edits kept to be put back (Rewind to here), for this session only.
        env: { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId), ...CLAUDE_FILE_CHECKPOINTS_ENV },
        statusSource,
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, statusSource)
      return { ok: true, statusSource }
    } catch (err) {
      removeHookSettings(req.sessionId)
      claudeSessions.delete(req.sessionId)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a Codex session through `codex app-server` (see codexAppServerSessions.ts): a pipe in
   * the session host, its status read from the protocol itself, and no shell in between.
   */
  async function startCodexServer(req: SpawnRequest, ready?: (error?: string) => void): Promise<SpawnReply> {
    const base = req.command.trim() || 'codex'
    const fork = req.stream?.fork
    if (fork !== undefined && !isValidVendorSessionId(fork)) {
      return { ok: false, error: 'Invalid conversation to fork' }
    }
    const beforeTurn = req.stream?.beforeTurn
    if (beforeTurn !== undefined && (!fork || req.stream?.resume || !isValidVendorSessionId(beforeTurn))) {
      return { ok: false, error: 'Invalid turn to rewind to' }
    }
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId) }
    const stopped = stops.get(req.sessionId) ?? 0
    try {
      const { file, args } = pipeCommand(base, env)
      const p = await spawnPipe(req.sessionId, {
        file,
        args: [...args, 'app-server'],
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        env: { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId) },
        statusSource: 'hooks',
        protocol: 'codex-app-server',
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      if (!ready) unconfirmedCodex.delete(req.sessionId)
      const pointer = codexGuidePointer(req.cwd)
      runTerminal(req, p, 'hooks', {
        cwd: req.cwd,
        ...(req.stream?.options ? { options: req.stream.options } : {}),
        ...(req.stream?.resume ? { resume: req.stream.resume } : {}),
        ...(ready ? { verifyResume: true } : {}),
        ...(fork ? { fork } : {}),
        ...(beforeTurn ? { beforeTurn } : {}),
        version: app.getVersion(),
        ...(pointer ? { developerInstructions: pointer } : {}),
      }, null, ready)
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a session over the Agent Client Protocol (see acpSessions.ts): the agent's own ACP
   * command as a pipe in the session host, with no shell in between.
   */
  async function startAcp(req: SpawnRequest): Promise<SpawnReply> {
    const base = req.command.trim() || vendorById(req.vendor).command
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId) }
    const stopped = stops.get(req.sessionId) ?? 0
    try {
      const { file, args } = pipeCommand(base, env)
      const p = await spawnPipe(req.sessionId, {
        file,
        args: [...args, ...(acpAgentArgs(req.vendor, req.stream?.options) ?? [])],
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        env: { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId) },
        statusSource: 'hooks',
        protocol: 'acp',
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, 'hooks', null, { cwd: req.cwd, ...(req.stream?.resume ? { resume: req.stream.resume } : {}), version: app.getVersion() })
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** Why a Codex session's app-server was let go of, to say with its end. */
  const codexFailures = new Map<string, string>()

  function retainedCodexThread(req: SpawnRequest): { id: string; cwd: string } | undefined {
    if (!req.adopt) return undefined
    const saved = parseState(appState())?.sessions.find((s) => s.id === req.sessionId)
    if (!saved || !sameFolder(saved.cwd, req.cwd) || !isValidVendorSessionId(saved.vendorSessionId)) return undefined
    return { id: saved.vendorSessionId, cwd: req.cwd }
  }

  /**
   * A session's process, started or taken up: what it prints goes to the page, and its end too.
   * A chat-only session's output is read here instead (see claudeStreamSessions.ts and
   * codexAppServerSessions.ts); `codexStart` opens a Codex session's conversation.
   */
  function runTerminal(req: SpawnRequest, p: Terminal, statusSource: StatusSource, codexStart: CodexServerStart | null = null, acpStart: AcpStart | null = null, codexReady?: (error?: string) => void): void {
      const streamed = !req.stream
        ? null
        : acpStart
          ? acpStarted(req.sessionId, p, acpStart, {
              onSession: (id) => send('agent:vendor-session', req.sessionId, id),
              onStatus: (event) => p.statusHook({ ...event, sessionId: '' }),
              onInfo: (info) => send('agent:info', req.sessionId, info),
              onFailed: (message) => {
                codexFailures.set(req.sessionId, message)
                p.kill()
              },
            })
        : req.vendor === 'codex'
          ? codexServerStarted(
              req.sessionId,
              p,
              send,
              codexStart,
              (threadId) => {
                send('agent:vendor-session', req.sessionId, threadId)
                codexReady?.()
              },
              (rateLimits) => recordCodexRateLimits(rateLimits),
              (message) => {
                codexFailures.set(req.sessionId, message)
                if (codexReady) codexReady(message)
                else p.kill()
              },
              // The person's words, as what they send from the message box (see stream:send).
              () => delegated.personPrompted(req.sessionId),
              retainedCodexThread(req),
            )
          : streamStarted(req.sessionId, p, send, (payload) => onStatusLine(payload, req.sessionId), req.stream.resume ?? req.stream.sessionId)
      ptys.set(req.sessionId, p)
      // Started at the page's size; one taken up from the session host is at the size it had.
      if (req.adopt) terminalSizes.delete(req.sessionId)
      else terminalSizes.set(req.sessionId, { cols: Math.max(req.cols, 2), rows: Math.max(req.rows, 2) })
      statusSources.set(req.sessionId, statusSource)
      sessionFolders.set(req.sessionId, req.cwd)
      refreshChatFolders()
      endedAgents.delete(req.sessionId)
      markTails.delete(req.sessionId)
      let replayClaudeTasks = req.adopt && req.vendor === 'claude'
      p.onData((data, again, size) => {
        if (streamed) {
          if (!again) streamed(data)
          // When taking over a live Claude process, recover its task rows from the host's recent
          // output without replaying approvals or old replies into the chat.
          else if (replayClaudeTasks) {
            replayClaudeTasks = false
            streamed(data, true)
          }
          return
        }
        // The agent's shell says it has ended: kept here until the agent is started again.
        if (!again && req.vendor !== 'shell' && ptys.get(req.sessionId) === p && !endedAgents.has(req.sessionId)) {
          const read = readAgentEndedMark(markTails.get(req.sessionId) ?? '', data)
          if (read.seen) {
            endedAgents.add(req.sessionId)
            mailSessionStopped(req.sessionId)
            markTails.delete(req.sessionId)
          } else markTails.set(req.sessionId, read.tail)
        }
        terminalOutput(req.sessionId, data, again, size)
      })
      p.onStatus((status) => {
        if (ptys.get(req.sessionId) !== p) return
        const before = statuses.get(req.sessionId)?.status ?? 'not-started'
        statuses.set(req.sessionId, status)
        send('agent:status', req.sessionId, status.status, status.source)
        mobileChanged()
        noteWorking(req.sessionId, status.status)
        noteStatus(req.sessionId, before, status.status)
        mailStatusChanged(req.sessionId, status.status)
      })
      p.onExit(({ exitCode, error: printed, tail }) => {
        const error = stripVTControlCharacters(printed ?? codexFailures.get(req.sessionId) ?? '').trim() || undefined
        codexReady?.(error ?? 'Codex exited before reopening the conversation.')
        codexFailures.delete(req.sessionId)
        if (streamed && acpStart) acpEnded(req.sessionId, p)
        else if (streamed && req.vendor === 'codex') codexServerEnded(req.sessionId, p)
        else if (streamed) streamEnded(req.sessionId, p)
        // A restart may already have replaced this process; only clean up our own.
        if (ptys.get(req.sessionId) !== p) return
        ptys.delete(req.sessionId)
        terminalSizes.delete(req.sessionId)
        statusSources.delete(req.sessionId)
        statuses.delete(req.sessionId)
        mailSessionStopped(req.sessionId)
        agentsWorkingChanged()
        endedAgents.delete(req.sessionId)
        markTails.delete(req.sessionId)
        claudeSessions.delete(req.sessionId)
        lastAgentInfo.delete(req.sessionId)
        lastContext.delete(req.sessionId)
        codexSessions.delete(req.sessionId)
        releaseSession(req.sessionId)
        removeHookSettings(req.sessionId)
        stopWatchingCodexSession(req.sessionId)
        stopWatchingGrok(req.sessionId)
        for (const { win, pageId } of openWindows()) {
          // An attached page may just have released its view while the terminal ended.
          win.webContents.send('pty:exit', req.sessionId, exitCode, error, viewers.get(req.sessionId)?.has(pageId) ? tail : undefined)
        }
        sessionEndedForKeepAwake()
      })
  }

  ipcMain.on('cli:reply', (_e, id: unknown, reply: unknown) => cliAnswered(id, reply))
  ipcMain.handle('claude:names', () => currentClaudeNames())
  ipcMain.handle('codex:names', () => currentCodexNames())
  ipcMain.handle('approval:pending', () => pendingApprovals())
  ipcMain.handle('approval:answer', (_e, id: string, answer: ApprovalAnswer) => answerApproval(id, answer))
  // Escape or Ctrl+C in the terminal declined the prompt there.
  ipcMain.on('approval:release', (_e, sessionId: string) => releaseSession(sessionId))
  ipcMain.on('approval:chats', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.chats = ids
    chatsShownChanged()
    if (terminalWindows.size) readWorkbench(w)
  })
  ipcMain.on('pty:write', (_e, sessionId: string, data: string) => {
    // A stream-mode session takes lines only from the app itself, never keys from the page.
    if (!isStreamSession(sessionId) && !isCodexServerSession(sessionId) && !isAcpSession(sessionId)) ptys.get(sessionId)?.write(data)
  })
  const cleanChatAttachments = (attachments: unknown): ChatAttachment[] => {
    const files = Array.isArray(attachments)
      ? attachments.filter((a): a is ChatAttachment => !!a && typeof a === 'object' && typeof a.path === 'string' && isAbsolute(a.path)).slice(0, 32)
      : []
    return files.map((a) => ({ path: a.path, image: a.image === true }))
  }
  ipcMain.handle('stream:send', (_e, sessionId: unknown, text: unknown, attachments: unknown) => {
    if (typeof sessionId !== 'string' || typeof text !== 'string' || movingCodex.has(sessionId) || unconfirmedCodex.has(sessionId)) return false
    const clean = cleanChatAttachments(attachments)
    const acp = isAcpSession(sessionId)
    const codex = !acp && isCodexServerSession(sessionId)
    const sent = acp ? acpSend(sessionId, text, clean) : codex ? codexServerSend(sessionId, text, clean) : streamSend(sessionId, text, clean)
    // Files with no words are the person's (another agent sends words). Words say whose they are
    // where no hook does (Claude Code's does).
    if (sent && (text.trim() ? (acp || codex) && isPersonsPrompt(text) : clean.length > 0)) delegated.personPrompted(sessionId)
    return sent
  })
  ipcMain.handle('stream:interrupt', (_e, sessionId: unknown) => typeof sessionId === 'string' && (isAcpSession(sessionId) ? acpCancel(sessionId) : isCodexServerSession(sessionId) ? codexServerInterrupt(sessionId) : streamInterrupt(sessionId)))
  ipcMain.handle('stream:tasks', (_e, sessionId: unknown) => typeof sessionId === 'string' ? streamTasks(sessionId) : [])
  ipcMain.handle('stream:task-output', (_e, sessionId: unknown, taskId: unknown) =>
    typeof sessionId === 'string' && typeof taskId === 'string' ? streamTaskOutput(sessionId, taskId) : null)
  ipcMain.handle('stream:stop-task', (_e, sessionId: unknown, taskId: unknown) =>
    typeof sessionId === 'string' && typeof taskId === 'string' && streamStopTask(sessionId, taskId))
  ipcMain.handle('stream:set-options', (_e, sessionId: unknown, change: unknown) => {
    if (typeof sessionId !== 'string' || !change || typeof change !== 'object') return false
    const c = change as { model?: unknown; permission?: unknown }
    const model = c.model === null ? null : isValidOptionValue(c.model) ? c.model : undefined
    const permission = typeof c.permission === 'string' && /^[A-Za-z]{1,40}$/.test(c.permission) ? c.permission : undefined
    return streamSetOptions(sessionId, { ...(model !== undefined ? { model } : {}), ...(permission ? { permission } : {}) })
  })
  ipcMain.handle('codex:set-turn-options', (_e, sessionId: unknown, overrides: unknown) => typeof sessionId === 'string' && codexServerSetTurnOptions(sessionId, cleanCodexTurnOverrides(overrides)))
  ipcMain.handle('codex:side-question', async (event, req: CodexSideQuestion) => {
    if (!req || [req.id, req.sessionId, req.threadId, req.model, req.question].some(value => typeof value !== 'string') ||
        !req.id || !req.sessionId || req.model.length > 200) return { ok: false, error: 'not-ready' }
    const state = parseState(appState())
    const session = state?.sessions.find(s => s.id === req.sessionId)
    if (!session || session.vendor !== 'codex' || session.draft || session.archived || !session.cwd ||
        session.vendorSessionId !== req.threadId) return { ok: false, error: 'not-ready' }
    const command = vendorCommand(state?.settings, 'codex')
    const env = { ...process.env, ...vendorEnv(state?.settings, 'codex') }
    const cancel = () => cancelCodexSideQuestion(req.sessionId, req.id)
    event.sender.once('destroyed', cancel)
    try {
      return await askCodexSideQuestion(req, { cwd: session.cwd, command, env, version: app.getVersion() })
    } finally {
      event.sender.removeListener('destroyed', cancel)
    }
  })
  ipcMain.on('codex:side-question:cancel', (_event, sessionId: unknown, id: unknown) => {
    if (typeof sessionId === 'string' && typeof id === 'string') cancelCodexSideQuestion(sessionId, id)
  })
  ipcMain.handle('codex:plan-mode', (_e, sessionId: unknown, toggle: unknown) => typeof sessionId === 'string' ? codexPlanMode(sessionId, toggle === true) : { enabled: false })
  ipcMain.handle('codex:follow-ups', (_e, sessionId: unknown) => typeof sessionId === 'string' ? codexFollowUps(sessionId) : [])
  ipcMain.handle('codex:turn-diff', (_e, sessionId: unknown) => typeof sessionId === 'string' ? codexTurnDiff(sessionId) : null)
  ipcMain.handle('codex:follow-up-edit', (_e, sessionId: unknown, edit: unknown) => {
    if (typeof sessionId !== 'string' || !edit || typeof edit !== 'object') return false
    if (movingCodex.has(sessionId) || unconfirmedCodex.has(sessionId)) return false
    const { kind, text, attachments, id, by } = edit as Record<string, unknown>
    if (kind === 'add' && typeof text === 'string') return editCodexFollowUp(sessionId, { kind, text, attachments: cleanChatAttachments(attachments) })
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return false
    if (kind === 'delete' || kind === 'send') return editCodexFollowUp(sessionId, { kind, id })
    if (kind === 'edit' && typeof text === 'string') return editCodexFollowUp(sessionId, { kind, id, text })
    if (kind === 'move' && (by === -1 || by === 1)) return editCodexFollowUp(sessionId, { kind, id, by })
    return false
  })
  ipcMain.handle('codex:review', (_e, sessionId: unknown, branch: unknown) => {
    const base = branch === null ? null : cleanStartingPoint(branch)
    return typeof sessionId === 'string' && base !== undefined ? codexServerReview(sessionId, base) : 'failed'
  })
  // Windows drawing a terminal at different sizes: the last to say (the one in front) sets it,
  // and the size it has already is not set again (a terminal set to its size redraws).
  ipcMain.on('pty:resize', (e, sessionId: string, cols: number, rows: number) => {
    const detached = terminalWindows.get(sessionId)
    if (detached && detached.opener !== e.sender.id) return
    const size = { cols: Math.max(cols, 2), rows: Math.max(rows, 2) }
    const before = terminalSizes.get(sessionId)
    if ((before?.cols === size.cols && before.rows === size.rows) || !ptys.has(sessionId)) return
    terminalSizes.set(sessionId, size)
    // A test run keeps each size set (globalThis.oyakataTestTerminalSizes).
    if (hiddenWindow) {
      const test = globalThis as { oyakataTestTerminalSizes?: Record<string, string[]> }
      test.oyakataTestTerminalSizes = { ...test.oyakataTestTerminalSizes, [sessionId]: [...(test.oyakataTestTerminalSizes?.[sessionId] ?? []), `${size.cols}x${size.rows}`] }
    }
    try {
      ptys.get(sessionId)?.resize(size.cols, size.rows)
    } catch {
      // The process may have exited between the resize and this call.
    }
  })
  ipcMain.handle('pty:detached-terminals', () => [...terminalWindows.keys()])
  ipcMain.handle('pty:sleep-worktree', (e, sessionId: unknown, path: unknown) =>
    windowOf(e.sender) && typeof sessionId === 'string' && typeof path === 'string' ? sleepHiddenWorktree(sessionId, path) : [])
  ipcMain.on('pty:kill', (_e, sessionId: string) => killSession(sessionId))
  // Stopped, and the process waited for: its folder is let go of (Windows will not delete a folder in use).
  ipcMain.handle('pty:stop', (_e, sessionId: string) => {
    const p = ptys.get(sessionId)
    // Kept until it has really ended, though it leaves the list now: asked again meanwhile, it is
    // still waited for, not taken as gone.
    if (p && !ending.has(sessionId)) {
      ending.set(
        sessionId,
        new Promise<void>((done) =>
          p.onExit(() => {
            ending.delete(sessionId)
            done()
          }),
        ),
      )
    }
    const exit = ending.get(sessionId)
    killSession(sessionId)
    // True once it has ended (or there was none); false if it had not after 5 s.
    if (!exit) return true
    return Promise.race([exit.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), 5000))])
  })
  // A chat's files put back as they were before one of its messages, by Claude Code itself (its
  // session stopped first: see the renderer's onRewind). What it said is returned.
  ipcMain.handle('claude:rewind-files', (_e, req: { command: string; cwd: string; env?: Record<string, string>; conversation: string; messageId: string }) => {
    const rewind = claudeRewindFilesArgs(req.conversation, req.messageId)
    if (!rewind || !req.cwd || !existsSync(req.cwd)) return { ok: false, output: 'Nothing to put back.' }
    const env = { ...process.env, ...userEnv(req.env), ...CLAUDE_FILE_CHECKPOINTS_ENV }
    let program: { file: string; args: string[] }
    try {
      program = pipeCommand(req.command.trim() || 'claude', env)
    } catch (err) {
      return { ok: false, output: err instanceof Error ? err.message : String(err) }
    }
    return new Promise<{ ok: boolean; output: string }>((resolve) => {
      execFileHidden(program.file, [...program.args, ...rewind], { cwd: req.cwd, env, timeout: 120_000 }, (error, stdout, stderr) =>
        resolve({ ok: !error, output: `${stdout}${stderr}`.trim().slice(0, 2000) }),
      )
    })
  })
}

/**
 * Sessions whose agent has ended, its shell left open (see AGENT_ENDED_MARK), and the end of each
 * agent's last output, where a mark may have been cut in two.
 */
const endedAgents = new Set<string>()
const markTails = new Map<string, string>()

/**
 * Whether a session runs, for the oyakata command and the messages it sends: its terminal taken up
 * here, or one the session host left running that no window has taken up yet (a tab behind
 * another, a workbench not shown, after the app started again).
 */
function runsHere(sessionId: string): boolean {
  return ptys.has(sessionId) || !!foundTerminal(sessionId)
}

/** Whether a session's agent has ended, its shell left open: as its output said, or as the host said when the app found it. */
function agentEndedHere(sessionId: string): boolean {
  return endedAgents.has(sessionId) || foundTerminal(sessionId)?.agentEnded === true
}

/** Check the entire worktree in the process that dispatches the stops, with no wait between them. */
function sleepHiddenWorktree(sessionId: string, path: string): string[] {
  const state = parseState(appState())
  const selected = state?.sessions.find((s) => s.id === sessionId && !s.archived)
  const key = projectKey(path, process.platform)
  if (!state || !selected?.worktree || projectKey(selected.worktree.path, process.platform) !== key) return []

  const members = state.sessions.filter((s) => !s.archived && s.worktree && projectKey(s.worktree.path, process.platform) === key)
  const openWorkbenches = new Set(openWindows().map((w) => w.workbenchId))
  const openTabs = new Set(state.workbenches.filter((w) => openWorkbenches.has(w.id)).flatMap((w) => sessionsInLayout(w.layout)))
  const approvals = new Set(pendingApprovals().map((p) => p.sessionId))
  if (members.some(({ id }) => {
    if (openTabs.has(id) || terminalWindows.has(id) || starting.has(id)) return true
    // An exited agent may still have a shell and an interrupted turn saved for recovery.
    const status = statuses.get(id)?.status
    return runsHere(id) && status !== 'exited' && (isWorkingStatus(status) || approvals.has(id))
  })) return []

  const stopped = members.map((s) => s.id).filter(runsHere)
  for (const id of stopped) {
    killSession(id)
    statuses.delete(id)
  }
  if (stopped.length) send('pty:worktree-slept', stopped)
  return stopped
}

/** Stops a session's process and forgets what was kept for it. */
function killSession(sessionId: string): void {
  cancelCodexSideQuestion(sessionId)
  stops.set(sessionId, (stops.get(sessionId) ?? 0) + 1)
  ptys.get(sessionId)?.kill()
  ptys.delete(sessionId)
  // One a host left running runs, that no window took up: ended there.
  endFound(sessionId)
  statusSources.delete(sessionId)
  endedAgents.delete(sessionId)
  markTails.delete(sessionId)
  claudeSessions.delete(sessionId)
  // Its exit, once ptys no longer holds it, cleans up nothing (see runTerminal): forgotten here.
  lastContext.delete(sessionId)
  codexSessions.delete(sessionId)
  releaseSession(sessionId)
  removeHookSettings(sessionId)
  stopWatchingCodexSession(sessionId)
  stopWatchingGrok(sessionId)
  sessionEndedForKeepAwake()
}

/**
 * Windows: no title bar and no menu bar. The top bar of the page is the title bar (it can be dragged), the
 * window buttons are drawn over its right end, and the menu is the ☰ at its
 * left. macOS: the same top bar, with the window buttons at its left end, and the system's menu
 * bar kept (its shortcuts, such as Cmd+C, come from it). Linux: no frame at all, and the page draws
 * the window buttons at the top bar's right end, as Windows shows them; the system still moves the
 * window by the top bar (a double-click maximizes it) and resizes it by its edges.
 *
 * Height of the top bar, which the window buttons drawn over it must match.
 */
const TITLE_BAR_HEIGHT = 36

function titleBarColors(): { color: string; symbolColor: string; height: number } {
  const dark = nativeTheme.shouldUseDarkColors
  return { color: dark ? '#171717' : '#f7f7f7', symbolColor: dark ? '#ededed' : '#171717', height: TITLE_BAR_HEIGHT }
}

/** The app's language (see the renderer's i18n.ts); only the About box uses it here. */
let uiLanguage: 'en' | 'ja' = 'en'

/** What the ☰ menu and its shortcuts ask of the window they are in. Unknown actions are ignored. */
function runMenuAction(action: unknown, w: BrowserWindow | null): void {
  if (!w || w.isDestroyed()) return
  const wc = w.webContents
  switch (action) {
    case 'undo': return wc.undo()
    case 'redo': return wc.redo()
    case 'cut': return wc.cut()
    case 'copy': return wc.copy()
    case 'paste': return wc.paste()
    case 'selectAll': return wc.selectAll()
    case 'zoomIn': return wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 5))
    case 'zoomOut': return wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3))
    case 'resetZoom': return wc.setZoomLevel(0)
    case 'fullScreen': return w.setFullScreen(!w.isFullScreen())
    case 'reload': return loadPage(w)
    case 'devTools': return wc.toggleDevTools()
    case 'minimize': return w.minimize()
    case 'maximize': return w.isMaximized() ? w.unmaximize() : w.maximize()
    case 'close': return w.close()
    case 'quit': return app.quit()
    case 'about':
      void showAbout(w)
      return
    case 'logs':
      void openLocalPath(logsFolder())
      return
    case 'copyProblemReport':
      copyToClipboard(problemReportDraft(aboutFacts()))
      return
    case 'reportProblem': {
      const url = problemReportUrl(aboutFacts())
      if (!url) return
      void openUrl(url)
      return
    }
  }
}

declare const __BUILD_COMMIT__: string
declare const __BUILD_DATE__: string

/** The facts of this build, for the About box. */
function aboutFacts(): AboutFacts {
  return {
    version: app.getVersion(),
    commit: __BUILD_COMMIT__,
    built: __BUILD_DATE__,
    electron: process.versions.electron ?? '',
    chromium: process.versions.chrome ?? '',
    node: process.versions.node,
    v8: process.versions.v8,
    os: `${type()} ${process.arch} ${release()}`,
  }
}

function aboutText(): string {
  return `${productName}\n${aboutLines(aboutFacts()).join('\n')}`
}

/**
 * The About box: the facts only, with Copy to put them in a bug report and a link to the
 * source. In a test run, what it would show is noted instead.
 */
async function showAbout(w: BrowserWindow): Promise<void> {
  const text = aboutText()
  const [, ...facts] = text.split('\n')
  if (hiddenWindow) {
    ;(globalThis as { oyakataTestAbout?: unknown }).oyakataTestAbout = text
    return
  }
  const ja = uiLanguage === 'ja'
  const buttons = ja ? ['OK', 'コピー', 'GitHub'] : ['OK', 'Copy', 'GitHub']
  const { response } = await dialog.showMessageBox(w, {
    type: 'info',
    title: ja ? `${productName} について` : `About ${productName}`,
    message: productName,
    detail: facts.join('\n'),
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (response === 1) clipboard.writeText(text)
  if (response === 2) void openUrl(REPOSITORY_URL)
}

/**
 * Loads the app's page, telling it the theme in use now, so its first paint matches the
 * window's background before it has read the saved state. Reloading goes through here too,
 * so a reload after the theme was changed paints in the new one.
 */
function loadPage(win: BrowserWindow): void {
  const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  // A test run's page asks its questions without windows of the system's (see main.tsx).
  const query: Record<string, string> = hiddenWindow ? { theme, test: '1' } : { theme }
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    void win.loadURL(url.toString())
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  }
}

/** The number on the taskbar button (Windows), for each window as it opens (see badge:set). */
let badgeOverlay: { image: Electron.NativeImage | null; description: string } | null = null

/**
 * Makes a window of the app, showing a workbench. One opened again (at the start, or after it was
 * folded) is where it was; a new one opens a little below and to the right of the window in front.
 */
function createWindow(workbenchId?: string, again?: { place: WindowPlace; entry?: KeptEntry }, unseen = false): BrowserWindow {
  // No menu bar (the top bar's app menu has what the app does). On macOS, where the menu is at the
  // top of the screen, the usual minimum: the app's (About, Hide, Quit), Edit's (so copy, paste and
  // undo work in text boxes) and Window's. Electron's own would also reload the page and open its
  // developer tools.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)
  const first = !leadWindow()
  // Test runs keep their windows off screen.
  const place = hiddenWindow ? null : (again?.place ?? null)
  const beside = first || again ? null : (BrowserWindow.getFocusedWindow() ?? leadWindow())?.getNormalBounds()
  // The saved theme, before the window is made: its background and the page's first paint
  // then follow it rather than the system's, so an app set to dark does not flash white.
  nativeTheme.themeSource = themeSetting(savedSettings())
  const w = new BrowserWindow({
    width: place?.width ?? beside?.width ?? WINDOW_DEFAULT_SIZE.width,
    height: place?.height ?? beside?.height ?? WINDOW_DEFAULT_SIZE.height,
    ...(place?.x !== undefined && place.y !== undefined ? { x: place.x, y: place.y } : beside ? { x: beside.x + 32, y: beside.y + 32 } : {}),
    minWidth: WINDOW_MIN_SIZE.width,
    minHeight: WINDOW_MIN_SIZE.height,
    title: baseWindowTitle,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#f7f7f7',
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarColors() } : {}),
    // The window buttons are 12 px tall: in the middle of the top bar, as far from the left as from the top.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 12, y: (TITLE_BAR_HEIGHT - 12) / 2 } } : {}),
    // Linux: no frame (it has no title bar to hide); the page draws the window buttons.
    ...(process.platform === 'linux' ? { frame: false } : {}),
    // Automated tests: the window is placed far off screen, kept out of the
    // taskbar and never takes focus, so nothing appears on the user's screen.
    // It is still shown (inactive), because a window that is never shown stops painting.
    ...(hiddenWindow ? { x: -32000, y: -32000, skipTaskbar: true, focusable: false, show: false } : unseen ? { show: false } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      // A hidden window must keep rendering and running timers at full speed.
      backgroundThrottling: !hiddenWindow,
      // The app's own browser shows pages in <webview>s, each kept apart from the app (see browser.ts).
      webviewTag: true,
    },
  })
  const page = w.webContents
  const me: AppWindow = { win: w, pageId: page.id, workbenchId: workbenchId ?? null, shown: new Set(), chats: [], applied: 0, owns: [] }
  appWindows.set(page.id, me)
  if (workbenchId) tellWorkbenchesShown()

  if (hiddenWindow) {
    // Windows makes a new window no larger than the screen. A computer that runs the tests with
    // no one signed in has a 1024×768 screen, so the size asked for is set again once shown.
    const width = beside?.width ?? WINDOW_DEFAULT_SIZE.width
    const height = beside?.height ?? WINDOW_DEFAULT_SIZE.height
    w.once('ready-to-show', () => {
      w.showInactive()
      const [shownWidth, shownHeight] = w.getSize()
      if (shownWidth !== width || shownHeight !== height) w.setSize(width, height)
    })
  }
  if (place?.maximized) w.maximize()
  // Saved in test runs too (to their own data folder), so the saving can be checked.
  keepWindowPlace(w, () => me.workbenchId, again?.entry)
  if (badgeOverlay) w.setOverlayIcon(badgeOverlay.image, badgeOverlay.description)
  // The page's maximize button (Linux) shows whether the window is maximized.
  const tellMaximized = () => !w.isDestroyed() && w.webContents.send('window:maximized', w.isMaximized())
  w.on('maximize', tellMaximized)
  w.on('unmaximize', tellMaximized)
  w.on('app-command', (event, command) => {
    if (command !== 'browser-backward' && command !== 'browser-forward') return
    event.preventDefault()
    page.send('window:conversation-history', command === 'browser-backward' ? -1 : 1)
  })
  // The window buttons follow the theme, like the top bar they are drawn over (macOS draws its own).
  if (process.platform === 'win32') {
    const recolor = () => !w.isDestroyed() && w.setTitleBarOverlay(titleBarColors())
    nativeTheme.on('updated', recolor)
    w.on('closed', () => nativeTheme.off('updated', recolor))
  }

  // The native title follows this window's workbench, even when its page reloads.
  w.on('page-title-updated', (e) => e.preventDefault())

  // The window never leaves the app's page: a file dropped outside the chat's message box
  // would otherwise open in the window in place of the app.
  page.on('will-navigate', (e) => e.preventDefault())
  // The editor holds an unsaved draft. A native question also works during page unload.
  page.on('will-prevent-unload', (event) => {
    if (quitAgreed || (!me.fileSaves && confirmDiscardFileEdits(w))) event.preventDefault()
  })
  // A crashed page, or one loading again, shows nothing (no chat, no session, no terminal)
  // until it says so again.
  const pageGone = () => {
    me.shown = new Set()
    me.chats = []
    me.owns = []
    for (const detached of terminalWindows.values()) {
      if (detached.opener === me.pageId && !detached.win.isDestroyed()) detached.win.destroy()
    }
    chatsShownChanged()
    dropViewer(me.pageId)
    unwatchChatsOf((key) => key.startsWith(`${me.pageId}\n`))
  }
  const clearFileEdits = () => {
    me.hasFileEdits = false
    finishFileSaves(me)
  }
  page.on('did-finish-load', clearFileEdits)
  page.on('render-process-gone', clearFileEdits)
  page.on('render-process-gone', pageGone)
  page.on('did-start-loading', pageGone)

  // A page of the app's browser that opens a window opens a tab of it instead.
  guardWebviews(page, (url) => page.send('browser:open', url), copyToClipboard)

  // The terminal's blank auxiliary window belongs to this renderer, so input, output and the
  // session's ownership stay together. Anything opened from a link goes to the system browser.
  page.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName.startsWith(TERMINAL_WINDOW_PREFIX)) {
      const id = frameName.slice(TERMINAL_WINDOW_PREFIX.length)
      const existing = terminalWindows.get(id)
      if (existing) showWindow(existing.win)
      if (existing || !ptys.has(id) || !viewers.get(id)?.has(page.id)) return { action: 'deny' }
      return {
        action: 'allow',
        outlivesOpener: false,
        overrideBrowserWindowOptions: {
          width: 820,
          height: 500,
          minWidth: 360,
          minHeight: 220,
          backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#f7f7f7',
          // Match the opener's process. This window holds only its blank, same-origin document.
          webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false },
          ...(hiddenWindow ? { x: -32000, y: -32000, skipTaskbar: true, focusable: false, show: false } : {}),
        },
      }
    }
    if (/^https?:\/\//.test(url)) void openUrl(url)
    return { action: 'deny' }
  })
  page.on('did-create-window', (child, { frameName }) => {
    const id = frameName.slice(TERMINAL_WINDOW_PREFIX.length)
    terminalWindows.set(id, { win: child, opener: page.id })
    send('pty:detached-terminals', [...terminalWindows.keys()])
    child.webContents.on('will-navigate', (e) => e.preventDefault())
    child.webContents.on('will-attach-webview', (e) => e.preventDefault())
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.on('closed', () => {
      if (terminalWindows.get(id)?.win === child) {
        terminalWindows.delete(id)
        send('pty:detached-terminals', [...terminalWindows.keys()])
      }
      readWorkbench(me)
      if (!w.isDestroyed() && !w.isVisible() && !terminalWindows.size) foldLater()
    })
    const seenInWindow = () => { if (inFront(child)) seen([id]) }
    for (const event of ['focus', 'show', 'restore'] as const) child.on(event as 'focus', seenInWindow)
    if (hiddenWindow) child.showInactive()
    seenInWindow()
  })

  loadPage(w)
  const shotPath = process.env.OYAKATA_SCREENSHOT
  if (shotPath && first) {
    page.once('did-finish-load', () => {
      setTimeout(async () => {
        const label = process.env.OYAKATA_SCREENSHOT_CLICK
        if (label) {
          await page.executeJavaScript(
            `[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))?.click()`,
          )
          await new Promise((r) => setTimeout(r, 1500))
        }
        const image = w.isDestroyed() ? null : await page.capturePage()
        if (image) writeFileSync(shotPath, image.toPNG())
        quitNow()
      }, 5000)
    })
  }

  // Closing a window when others are open closes it: its workbench's sessions run on. The last
  // one leaves the app running by its icon (see closesToTray); where it has none, closing quits,
  // and the page is asked first whether agents are working.
  w.on('close', (e) => {
    if (quitAgreed) return
    if (openWindows().some((o) => o !== me)) {
      if (me.fileSaves) {
        e.preventDefault()
        if (!me.closeAfterFileSaves) {
          me.closeAfterFileSaves = true
          void me.fileSaves.done.then(() => {
            me.closeAfterFileSaves = false
            if (!w.isDestroyed() && !quitAgreed) w.close()
          })
        }
      }
      return
    }
    e.preventDefault()
    if (closesToTray) closeToTray(w)
    else askToQuit()
  })
  // Windows is shutting down or signing out: it is not held up with a question.
  // (Set when it is certain: a shutdown can still be called off after it is asked about.)
  w.on('session-end', () => {
    quitAgreed = true
  })
  page.on('render-process-gone', forgetQuitQuestion)
  page.on('did-start-loading', forgetQuitQuestion)

  // In front again, what it shows is read.
  for (const event of ['focus', 'show', 'restore'] as const) w.on(event as 'focus', () => readWorkbench(me))

  w.on('closed', () => {
    appWindows.delete(me.pageId)
    finishFileSaves(me)
    // Opened again next time: the last one (folded, or closed where the app has no icon), and
    // every one when the app quits. One closed while others stay is not.
    windowGone(w, quitAgreed || !openWindows().length)
    tellWorkbenchesShown()
    // What it showed is shown no more: Codex's prompts for its chats go back to their terminals.
    chatsShownChanged()
    dropViewer(me.pageId)
    unwatchChatsOf((key) => key.startsWith(`${me.pageId}\n`))
    // What a phone asked it to do and it did not take counts as not done; what it took and never
    // answered, as unsure (see WindowActs).
    phoneActs.pageGone(me.pageId)
  })
  return w
}

/**
 * Where the session host's copies go (see hostFiles.ts): for the installed app, beside its other
 * folders in the user's local app data, outside the installation folder; else (a development
 * build, a test run) in the app's data folder.
 */
function hostHome(): string {
  const local = process.env.LOCALAPPDATA
  if (app.isPackaged && !process.env.OYAKATA_USER_DATA && process.platform === 'win32' && local) return join(local, productName, 'host')
  return join(app.getPath('userData'), 'host')
}

/** The terminal library's folder, as it is on disk (an installed app keeps it beside its archive, unpacked). */
function ptyFolder(): string {
  const dir = dirname(require.resolve('node-pty/package.json'))
  const unpacked = dir.replace(/\.asar([\\/])/, '.asar.unpacked$1')
  return unpacked !== dir && existsSync(unpacked) ? unpacked : dir
}

// The chat's images are served by the app (see chatImages.ts); a scheme of its own must be named before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: HTML_SCHEME, privileges: { standard: true, secure: true } }, { scheme: CHAT_IMAGE_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }])


/** The sessions' folders, the only ones whose changes are read (see changes.ts). */
function noteSessionFolders(state: unknown): void {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (Array.isArray(sessions)) setSessionFolders(sessions.flatMap((s) => (s && typeof s.cwd === 'string' ? [s.cwd] : [])))
}

/**
 * The app's state as the main process keeps it (as saved: see core's savedState), with the marks
 * it keeps (see attention.ts); undefined until it is first read from its file.
 */
let stateNow: unknown = undefined
/** How long a change waits before it is written, so a burst of changes is written once. */
const STATE_WRITE_MS = 300
let stateTimer: ReturnType<typeof setTimeout> | null = null

/** The state, read from its file the first time. */
function appState(): unknown {
  if (stateNow === undefined) {
    // Before anything is written: whether this is the first run (see firstRun.ts).
    noteFirstRun(app.getPath('userData'), statePath())
    let read: unknown = null
    try {
      // New session pages written before are not opened again: nothing was started on them.
      read = withoutDrafts(existsSync(statePath()) ? JSON.parse(readFileSync(statePath(), 'utf8')) : null)
    } catch {
      // Not readable: none (the page starts afresh, and does not end the host's sessions).
    }
    noteSessionFolders(read)
    noteState(read)
    noteWorkingState(read)
    stateNow = withAttention(read)
  }
  return stateNow
}

/**
 * The state as a window's page gets it: showing the window's workbench. A window that shows none
 * yet (the first, as the app starts) takes the one the state was left on.
 */
function stateFor(w: AppWindow | undefined): unknown {
  const state = appState() as { activeWorkbenchId?: unknown; workbenches?: unknown } | null
  if (!w || !state || typeof state !== 'object') return state
  const has = (id: string | null) => !!id && Array.isArray(state.workbenches) && state.workbenches.some((b) => b && b.id === id)
  // Opened for a workbench that is gone, or that another window shows (two windows opened again
  // at the start): the one the state was left on, or another no window shows. None: it closes.
  const others = shownElsewhere(w)
  if (!has(w.workbenchId) || others.includes(w.workbenchId!)) {
    const ids = Array.isArray(state.workbenches) ? state.workbenches.flatMap((b) => (b && typeof b.id === 'string' ? [b.id as string] : [])) : []
    const free = [typeof state.activeWorkbenchId === 'string' ? state.activeWorkbenchId : '', ...ids].find((id) => has(id) && !others.includes(id))
    w.workbenchId = free ?? null
    tellWorkbenchesShown()
    if (!free && openWindows().length > 1) setImmediate(() => !w.win.isDestroyed() && w.win.close())
  }
  return { ...state, activeWorkbenchId: w.workbenchId }
}

/** The workbenches shown in windows other than this one. */
function shownElsewhere(w: AppWindow | undefined): string[] {
  return openWindows().flatMap((o) => (o !== w && o.workbenchId ? [o.workbenchId] : []))
}

/** Updates native window titles and tells each page which workbenches are shown elsewhere. */
let workbenchesTold = new Map<number, string>()
/**
 * The window's icon (Alt+Tab, the taskbar), the app's own with a dot of the colour of the
 * workbench it shows at the lower right. Made again only when the colour changes; a window that
 * shows no coloured workbench keeps the app's icon. (macOS and Linux show the app's icon for all.)
 */
const MARK_ICON_PX = 256
const markedWith = new WeakMap<BrowserWindow, string>()
let baseIcon: Promise<Electron.NativeImage | null> | null = null
function markWindowIcon(win: BrowserWindow, color: unknown): void {
  if (process.platform !== 'win32' || hiddenWindow) return
  const hex = isWorkbenchColor(color) ? WORKBENCH_COLOR_HEX[color] : ''
  if ((markedWith.get(win) ?? '') === hex) return
  markedWith.set(win, hex)
  baseIcon ??= app.getFileIcon(process.execPath, { size: 'large' }).then((i) => (i.isEmpty() ? null : i), () => null)
  void baseIcon.then((icon) => {
    if (!icon || win.isDestroyed()) return
    if (!hex) return void win.setIcon(icon)
    // Alt+Tab asks for the large icon, bigger than 32 px on a high-density screen; a 32 px picture is
    // stretched there. So the dot is drawn on a 256 px copy and the system scales that down to each size.
    const big = icon.resize({ width: MARK_ICON_PX, height: MARK_ICON_PX, quality: 'best' })
    win.setIcon(nativeImage.createFromBitmap(withDot(big.toBitmap(), MARK_ICON_PX, hex), { width: MARK_ICON_PX, height: MARK_ICON_PX }))
  })
}

let workbenchesShown = ''
function tellWorkbenchesShown(): void {
  const windows = openWindows()
  // Which window shows which workbench is kept for the next launch too.
  const now = windows
    .map((w) => w.workbenchId ?? '')
    .join('\n')
  if (now !== workbenchesShown) windowPlacesChanged()
  workbenchesShown = now
  const workbenches = (appState() as { workbenches?: unknown } | null)?.workbenches
  const told = new Map<number, string>()
  for (const w of windows) {
    const shown = w.workbenchId && Array.isArray(workbenches) ? workbenches.find((b) => b?.id === w.workbenchId) : undefined
    markWindowIcon(w.win, shown?.color)
    const name = w.workbenchId && Array.isArray(workbenches) ? workbenches.find((b) => b?.id === w.workbenchId)?.name : undefined
    const title = typeof name === 'string' && name ? `${name} - ${baseWindowTitle}` : baseWindowTitle
    if (w.win.getTitle() !== title) w.win.setTitle(title)
    const ids = shownElsewhere(w).sort()
    const key = ids.join('\n')
    told.set(w.pageId, key)
    if (workbenchesTold.get(w.pageId) !== key) w.win.webContents.send('window:elsewhere', ids)
  }
  workbenchesTold = told
}

/** Changes the workbench a window shows, from here: its page is told as of another window's change. */
function showWorkbenchIn(w: AppWindow, workbenchId: string): void {
  w.workbenchId = workbenchId
  w.win.webContents.send('state:patched', { set: { activeWorkbenchId: workbenchId } }, w.applied)
}

/**
 * After a change, each window shows a workbench that is there and that no other window shows: one
 * whose workbench was taken away shows one no window shows, or closes when there is none (its
 * sessions run on).
 */
function settleWindows(): void {
  const state = appState() as { workbenches?: unknown } | null
  const ids = Array.isArray(state?.workbenches) ? state.workbenches.flatMap((b) => (b && typeof b.id === 'string' ? [b.id as string] : [])) : []
  if (!ids.length) return
  const taken = new Set<string>()
  for (const w of openWindows()) {
    if (w.workbenchId && ids.includes(w.workbenchId) && !taken.has(w.workbenchId)) {
      taken.add(w.workbenchId)
      continue
    }
    const free = ids.find((id) => !taken.has(id) && !openWindows().some((o) => o !== w && o.workbenchId === id))
    if (free) {
      taken.add(free)
      showWorkbenchIn(w, free)
    } else if (openWindows().length > 1) w.win.close()
  }
  tellWorkbenchesShown()
}

/**
 * A window's change to the state: applied, written a moment later, and passed on to the other
 * windows, each told how many of its own patches came before it. The workbench a window shows is
 * its own: kept as the state's (the one the app opens with next), but not passed on.
 */
function takePatch(from: AppWindow, n: number, patch: StatePatch): void {
  const now = appState()
  const { activeWorkbenchId: own, ...set } = patch.set ?? {}
  // Only the main process records model choices. A pending settings edit from another window
  // can still carry an older copy of that history.
  const incoming = set.settings as AppSettings | undefined
  const recentModels = (now as AppState | null)?.settings?.recentModels
  const oldHistory = incoming && typeof incoming === 'object' &&
    JSON.stringify(incoming.recentModels) !== JSON.stringify(recentModels)
  if (oldHistory) set.settings = { ...incoming, recentModels }
  // Switching to a workbench another window shows: that window comes to the front, and this one
  // stays as it was (whatever the change did to the workbench itself stands).
  const showing = typeof own === 'string' ? openWindows().find((w) => w !== from && w.workbenchId === own) : undefined
  const applied: StatePatch = showing ? { ...patch, set } :
    oldHistory ? { ...patch, set: { ...patch.set, settings: set.settings } } : patch
  keepState(applyStatePatch(now && typeof now === 'object' ? now : {}, applied))
  for (const id of applied.sessions?.remove ?? []) {
    if (hasDraftSession(id)) continue
    void draftAttachments.remove(id).catch(() => {})
    send('draft-attachments:changed', id, true)
  }
  from.applied = n
  if (typeof own === 'string' && !showing) from.workbenchId = own
  from.win.webContents.send('state:applied', n)
  if (oldHistory) from.win.webContents.send('state:patched', { set: { settings: set.settings } }, n)
  if (showing && from.workbenchId) showWorkbenchIn(from, from.workbenchId)
  if (showing) showWindow(showing.win)
  const passed: StatePatch = { ...patch }
  if (Object.keys(set).length) passed.set = set
  else delete passed.set
  // Only what the other windows have to take (a switch of workbench is this window's own).
  if (Object.keys(passed).length) for (const w of openWindows()) if (w !== from) w.win.webContents.send('state:patched', passed, w.applied)
  settleWindows()
}

function hasDraftSession(id: unknown): id is string {
  if (typeof id !== 'string') return false
  const sessions = (appState() as { sessions?: unknown } | null)?.sessions
  return Array.isArray(sessions) && sessions.some((session) => session?.id === id && !session.draft)
}

function draftAttachmentsChanged(id: string, from: number): void {
  for (const w of openWindows()) {
    if (w.win.webContents.id !== from) w.win.webContents.send('draft-attachments:changed', id, false)
  }
}

/** A change to the state: kept with the marks, written a moment later. */
function keepState(state: unknown): void {
  noteSessionFolders(state)
  noteState(state)
  noteWorkingState(state)
  stateNow = withAttention(state)
  writeStateSoon()
  mobileChanged()
}

function writeStateSoon(): void {
  if (stateTimer) return
  stateTimer = setTimeout(() => {
    const writing = writeStateInTime().finally(() => {
      if (stateWriting === writing) stateWriting = null
    })
    stateWriting = writing
  }, STATE_WRITE_MS)
}

/** A write of the state on its way (see writeStateInTime); quitting lets it finish first. */
let stateWriting: Promise<void> | null = null

/** Each write's number: a write that a later one has overtaken does not put its file in place. */
let stateWrites = 0

/** Writes the state as it is now, without holding up the main process. */
async function writeStateInTime(): Promise<void> {
  stateTimer = null
  if (stateNow === undefined || stateNow === null) return
  const n = ++stateWrites
  const file = statePath()
  const tmp = `${file}.${n}.tmp`
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(tmp, JSON.stringify(stateNow, null, 2), 'utf8')
    if (n === stateWrites) await renameInTime(tmp, file, () => n === stateWrites)
    else await unlink(tmp)
  } catch (err) {
    console.warn('Oyakata could not write its state:', err)
    await unlink(tmp).catch(() => {})
  }
}

/** Writes the state at once, as the app quits with a change not written yet. */
function writeStateNow(): void {
  if (stateTimer) clearTimeout(stateTimer)
  stateTimer = null
  if (stateNow === undefined || stateNow === null) return
  stateWrites++
  try {
    const file = statePath()
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(stateNow, null, 2), 'utf8')
    // No later write comes after this one: a busy file is waited for.
    renameSyncInTime(tmp, file)
  } catch (err) {
    console.warn('Oyakata could not write its state:', err)
  }
}

/** The marks changed: kept in the state, written a moment later, and told to the pages. */
function attentionChanged(): void {
  if (stateNow !== undefined) {
    stateNow = withAttention(stateNow)
    writeStateSoon()
  }
  send('attention:changed', attentionMarks())
}

/** The computer's notification for a session. Clicking it shows the window and the session. A test run keeps them in the app instead. */
function showNotification(note: AttentionNote): void {
  const sessionId = note.sessionId
  const title = note.title.slice(0, 200)
  const body = note.body.slice(0, 400)
  if (hiddenWindow) {
    const shown = globalThis as { oyakataTestNotifications?: unknown[] }
    shown.oyakataTestNotifications = [...(shown.oyakataTestNotifications ?? []), { sessionId, title, body }]
    return
  }
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body })
  // Kept, or it may be collected before it is clicked. A notification that left the screen is in
  // the notification center and can still be clicked there, so the last few are all kept.
  shownNotifications.add(notification)
  if (shownNotifications.size > KEPT_NOTIFICATIONS) shownNotifications.delete(shownNotifications.values().next().value!)
  notification.on('click', () => {
    shownNotifications.delete(notification)
    // A folded window is made again, and its page shows the session once it has loaded. Of
    // several windows, the one showing the session comes to the front, or the leading one.
    const folded = !leadWindow()
    const showing = openWindows().find((w) => w.shown.has(sessionId))?.win
    showWindow(showing)
    if (folded) clickedWhileFolded = sessionId
    else (showing ?? leadWindow())?.webContents.send('notify:clicked', sessionId)
  })
  notification.show()
}

function isWorkingStatus(status: SessionStatus | undefined): boolean {
  return status === 'working' || status === 'needs-approval' || status === 'background'
}

// Sessions whose agent is in the middle of a turn (working, waiting for an answer, or working in
// the background: its work ends with the app, and it is asked to go on again), written at
// once on every change, so the list outlives a quit or a crash: each is asked to continue when it
// is resumed. One whose agent exits as the app closes stays on it; one put away or removed goes.
const workingNow = new Set<string>()
function noteWorking(sessionId: string, status: SessionStatus): void {
  if (isWorkingStatus(status)) workingNow.add(sessionId)
  else if (status !== 'exited') workingNow.delete(sessionId)
  else return agentsWorkingChanged()
  saveWorking()
  agentsWorkingChanged()
}
function noteWorkingState(state: unknown): void {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (!Array.isArray(sessions)) return
  const listed = new Set(sessions.flatMap((s) => (s && typeof s.id === 'string' && s.archived !== true ? [s.id as string] : [])))
  let changed = false
  for (const id of [...workingNow]) {
    if (listed.has(id)) continue
    workingNow.delete(id)
    changed = true
  }
  if (changed) saveWorking()
}
function saveWorking(): void {
  try {
    writeFileSync(join(app.getPath('userData'), 'working-sessions.json'), JSON.stringify([...workingNow]))
  } catch {
    // Without the file, a turn cut off by a restart is simply not continued.
  }
}
/** Sessions whose agent is working now, in the background too, keep the computer awake (one waiting for an answer does not). */
function agentsWorkingChanged(): void {
  setWorkingForKeepAwake([...statuses].flatMap(([id, s]) => (s.status === 'working' || s.status === 'background' ? [id] : [])))
}

/**
 * A window closed to its icon is folded after this long: its page is let go (with the memory of
 * the page and of drawing it), and opening it again loads the page anew, as it was. Opened again
 * sooner, it is only shown. Tests give a shorter time (OYAKATA_FOLD_AFTER_MS).
 */
const FOLD_AFTER_MS = Number(process.env.OYAKATA_FOLD_AFTER_MS) > 0 ? Number(process.env.OYAKATA_FOLD_AFTER_MS) : 10 * 60_000
/** How long a page has to say what it keeps of its view before it is folded without. */
const FOLD_ASK_MS = 2000
/** What it keeps is let go when larger than this. */
const FOLDED_VIEW_MAX = 4 * 1024 * 1024
let foldTimer: ReturnType<typeof setTimeout> | null = null
/** What the folded page kept of its view (where each chat was read), for the page that loads next. */
let foldedView: unknown = null
/** A notification clicked while the window was folded: its session, for the page that loads. */
let clickedWhileFolded: string | null = null

function foldLater(): void {
  stopFolding()
  foldTimer = setTimeout(() => void fold(), FOLD_AFTER_MS)
}

function stopFolding(): void {
  if (foldTimer) clearTimeout(foldTimer)
  foldTimer = null
}

/** The closed window's page is let go, once it has said what it keeps of its view. */
async function fold(): Promise<void> {
  foldTimer = null
  // Only the last window is closed to the icon (others close); it is folded when it is the only one.
  const open = openWindows()
  const w = open.length === 1 ? open[0]!.win : null
  if (!w || w.isVisible() || quitAsked || terminalWindows.size) return
  const view = await new Promise<unknown>((resolve) => {
    const done = (v: unknown) => {
      clearTimeout(timer)
      ipcMain.removeListener('app:folded', onAnswer)
      resolve(v)
    }
    const onAnswer = (e: Electron.IpcMainEvent, v: unknown) => e.sender === w.webContents && done(v ?? null)
    const timer = setTimeout(() => done(null), FOLD_ASK_MS)
    ipcMain.on('app:folded', onAnswer)
    if (w.webContents.isCrashed()) done(null)
    else w.webContents.send('app:fold')
  })
  // Opened again meanwhile (or another window), or quitting: not folded.
  if (leadWindow() !== w || openWindows().length !== 1 || w.isVisible() || quitAsked || terminalWindows.size) return
  if (open[0]?.hasFileEdits || open[0]?.fileSaves) return
  try {
    foldedView = view !== null && JSON.stringify(view).length <= FOLDED_VIEW_MAX ? view : null
  } catch {
    foldedView = null
  }
  w.destroy()
}

/**
 * Brings a window back (the leading one unless named): from the notification area, a
 * notification, or the app started again.
 */
function showWindow(which?: BrowserWindow): void {
  stopFolding()
  // Folded: made again where it was, and its page loads as it was.
  if (!leadWindow()) {
    if (!app.isReady()) return
    const away = keptWindowsAway()
    for (const k of away) createWindow(k.lastWorkbench ?? undefined, { place: k.place, entry: k })
    if (!away.length) createWindow()
  }
  const w = which && !which.isDestroyed() ? which : leadWindow()
  if (!w) return
  if (w.isMinimized()) w.restore()
  // A test run never takes the focus (see hiddenWindow).
  if (hiddenWindow) return w.showInactive()
  w.show()
  w.focus()
}

/** A workbench in a window of its own: the window showing it already comes to the front, or a new one opens. */
function openWorkbenchWindow(workbenchId: string): void {
  const showing = openWindows().find((w) => w.workbenchId === workbenchId)
  if (showing) return showWindow(showing.win)
  createWindow(workbenchId)
}

/** The words of the icon and its first note, in the app's language. */
function trayWords(): TrayWords {
  return uiLanguage === 'ja' ? { open: '開く', quit: '完全に終了' } : { open: 'Open', quit: 'Quit completely' }
}

/** Set once the person has been told where the app went when its window was first closed. */
function trayToldFile(): string {
  return join(app.getPath('userData'), 'told-of-tray')
}

/** The window closed: it goes, and the app runs on by its icon. The first time, it says so. */
function closeToTray(w: BrowserWindow): void {
  // macOS: a full-screen window leaves its space first, or an empty one stays behind.
  if (w.isFullScreen()) {
    w.once('leave-full-screen', () => w.hide())
    w.setFullScreen(false)
  } else w.hide()
  foldLater()
  if (existsSync(trayToldFile())) return
  const ja = uiLanguage === 'ja'
  const mac = process.platform === 'darwin'
  tellFromTray(
    ja ? '親方' : productName,
    mac
      ? ja
        ? '親方はメニューバーで動き続けています。止めるときはアイコン → 完全に終了'
        : `${productName} keeps running in the menu bar. To stop it, click its icon → Quit completely.`
      : ja
        ? '親方は右下で動き続けています。止めるときは右クリック → 完全に終了'
        : `${productName} keeps running at the bottom right. To stop it, right-click its icon → Quit completely.`,
  )
  try {
    writeFileSync(trayToldFile(), '')
  } catch {
    // Not kept: it is said again next time.
  }
}

const resumeRequests: (string | null)[] = launchResume ? [launchResume.id] : []
let desktopStarted = false
let resuming = false

function resumeProblem(en: string, ja: string): void {
  const message = uiLanguage === 'ja' ? ja : en
  console.warn(message)
  if (hiddenWindow) {
    const tests = globalThis as { oyakataTestResumeProblems?: string[] }
    tests.oyakataTestResumeProblems = [...(tests.oyakataTestResumeProblems ?? []), message]
    return
  }
  void dialog.showMessageBox({ type: 'info', message })
}

async function resumeClaudeFromLaunch(id: string | null): Promise<void> {
  if (!id) {
    resumeProblem('Use --resume-claude with a Claude Code conversation ID.', '--resume-claude には Claude Code の会話 ID を指定してください。')
    return
  }
  const known = sessionOfConversation(parseState(appState()) ?? createInitialState(), 'claude', id)
  const existing = known && (isStreamSession(known.id) || (runsHere(known.id) && !agentEndedHere(known.id)))
  const conversation = known ? { vendor: 'claude' as const, id, cwd: known.cwd, title: known.title } : await findPastClaudeConversation(id)
  if (!conversation || !isAbsolute(conversation.cwd) || isNetworkPath(conversation.cwd)) {
    resumeProblem('That local Claude Code conversation could not be found.', 'その Claude Code の会話はこの PC 上に見つかりませんでした。')
    return
  }
  const tree = known ? null : await worktreeOf(conversation.cwd).catch(() => null)
  if (!existing && await claudeConversationInUse(id)) {
    resumeProblem('Close the Claude Code conversation in the other terminal before opening it here.', '別のターミナルで Claude Code の会話を閉じてから開いてください。')
    return
  }
  const raw = appState()
  const parsed = parseState(raw, { drafts: true })
  const state = parsed ?? createInitialState()
  const resumed = resumePastConversation(state, { ...conversation, ...(tree ? { worktree: tree } : {}) })
  if (!resumed) return
  const sessionId = resumed.session.id
  const current = openWindows().find((w) => w.win === leadWindow())
  const active = state.workbenches.find((w) => w.id === current?.workbenchId) ?? activeWorkbench(state)
  const holder = state.workbenches.find((w) => paneHolding(w.layout, sessionId))
  const target = paneHolding(active.layout, sessionId) ? active : holder ?? active
  const pane = paneHolding(target.layout, sessionId) ?? panesOf(target.layout)[0]
  if (!pane) return
  const next = updateLayout(resumed.state, target.id, (layout) => holder
    ? activateTab(layout, pane.id, sessionId)
    : setPaneSession(layout, pane.id, sessionId))
  const patch = diffState(parsed ? savedState(parsed) : raw, savedState(next))
  if (patch) {
    keepState(applyStatePatch(raw, patch))
    for (const w of openWindows()) w.win.webContents.send('state:patched', patch, w.applied)
  }
  const destination = openWindows().find((w) => w.workbenchId === target.id) ?? current
  if (destination) {
    if (destination.workbenchId !== target.id) showWorkbenchIn(destination, target.id)
    showWindow(destination.win)
  } else {
    openWorkbenchWindow(target.id)
  }
}

async function drainClaudeResumeRequests(): Promise<void> {
  if (!desktopStarted || resuming) return
  resuming = true
  try {
    while (resumeRequests.length) {
      try {
        await resumeClaudeFromLaunch(resumeRequests.shift() ?? null)
      } catch {
        resumeProblem('The Claude Code conversation could not be opened.', 'Claude Code の会話を開けませんでした。')
      }
    }
  } finally {
    resuming = false
  }
}

app.on('second-instance', (_event, _args, _cwd, data) => {
  if (uninstalling) return
  if (data && typeof data === 'object' && 'claudeResume' in data) {
    resumeRequests.push(checkedClaudeResumeId(data.claudeResume))
    void drainClaudeResumeRequests()
  } else showWindow()
})

app.whenReady().then(async () => {
  if (!isFirstInstance) return
  if (uninstalling) {
    const stopped = await stopSessionHostForUninstall(app.getPath('userData'), hostHome()).catch(() => false)
    app.exit(stopped ? 0 : 1)
    return
  }
  // Windows names notifications by this ID; the installer's shortcut carries the same one.
  if (process.platform === 'win32') app.setAppUserModelId(isDevBuild ? 'io.github.harady.oyakata.dev' : 'io.github.harady.oyakata')
  // A shell slow to start does not hold the window long; what starts after it is read uses its PATH.
  await Promise.race([loginShellEnv, new Promise((r) => setTimeout(r, LOGIN_SHELL_WAIT_MS))])
  setChatImageFolder(join(app.getPath('userData'), 'chat-images'))
  startMadeWorktrees(join(app.getPath('userData'), 'worktrees-made.json'))
  protocol.handle(CHAT_IMAGE_SCHEME, (request) => serveChatImage(request.url, request.headers.get('origin')))
  // Old images are removed once the app has settled, out of the way of its start.
  setTimeout(() => pruneChatImages(), 60_000).unref()
  // What the sessions run runs in a process of its own: a host left running when the app last went
  // is found again, or one is started now, so the first session need not wait. Settings files left
  // behind (by a crash, say) point at a port that no longer exists; those of the sessions a host
  // left running are their own still.
  // What comes to the endpoint for the agents' hooks, the session host's or the app's own.
  const hookHandlers: HookHandlers = {
    event: (event: AgentEvent) => {
      // Codex: once a hook names the conversation, the session-file search is not needed.
      if (conversationIdFromHook(event)) stopWatchingCodexSession(event.sessionId)
      // The session moved on, so a prompt still open in the chat was answered in the terminal.
      if (event.sessionId && SETTLING_EVENTS.has(event.name)) releaseSession(event.sessionId, { hooksOnly: true })
      if (event.name === 'Stop' && codexSessions.has(event.sessionId)) codexTurnEnded()
      // A prompt of the person's own: what the session does from here is theirs to hear of.
      if (event.byPerson && event.sessionId) delegated.personPrompted(event.sessionId)
      send('agent:event', event)
      if (event.sessionId) ptys.get(event.sessionId)?.statusHook(event)
      if (event.name === 'SubagentStart' && event.sessionId && event.agentId && event.transcriptPath) {
        void describeSubagent(event.sessionId, event.agentId, event.transcriptPath)
      }
    },
    permission: (sessionId, body, reply, gone) => {
      // Codex shows its own prompt only once the hook has answered, so it is held only while
      // a chat shows the session (see setChatsShown); otherwise it is answered at once with no decision.
      if (codexSessions.has(sessionId)) return holdApproval(sessionId, body, reply, gone, { waitsForChat: true })
      return claudeSessions.has(sessionId) && holdApproval(sessionId, body, reply, gone, { viaStream: isStreamSession(sessionId) })
    },
    statusLine: onStatusLine,
    cli: (payload, caller) =>
      handleCli(
        payload,
        caller,
        runsHere,
        (id, sessionId, request) => {
          const window = (request.kind === 'open-change' ? openWindows().find((w) => w.shown.has(sessionId))?.win : null) ?? leadWindow()
          if (!window) return false
          window.webContents.send('cli:request', id, sessionId, request)
          return true
        },
        agentEndedHere,
        (id) => sessionFolders.get(id) ?? (foundTerminal(id) ? parseState(appState())?.sessions.find((s) => s.id === id)?.cwd : undefined),
        sessionsCommand,
        sessionStarted,
        (seconds) => startProfile(seconds, logsFolder(), () => BrowserWindow.getAllWindows().map((w) => w.webContents)),
        (request, home, from) => inventoryCommand(request, parseState(appState()), home, from, (session) => {
          const id = session.id
          if (!runsHere(id)) return undefined
          const terminal = ptys.has(id)
            ? !isStreamSession(id) && !isCodexServerSession(id) && !isAcpSession(id)
            : !session.chatOnly
          return { folder: sessionFolders.get(id) ?? session.cwd, terminal }
        }),
      ),
  }
  startSessionMail(
    {
      state: () => (appState() as AppState | null) ?? null,
      // A terminal whose status is not told yet counts as idle: the window looks at its screen before
      // typing. One the session host left running, not taken up yet, runs as well: the window takes
      // it up to type in it.
      status: (id) => (runsHere(id) ? (statuses.get(id)?.status ?? 'running') : undefined),
      agentEnded: agentEndedHere,
      type: (id, text) => actInWindow(id, { kind: 'mail', text }, PHONE_ACT_MS, (why) => mailNotTaken(id, why)),
      startCodex: async (id, text, beforeSend, later) => {
        const ready = await actInWindow(id, { kind: 'mail', text: '', checkOnly: true }, PHONE_ACT_MS, (why) => mailNotTaken(id, why))
        if (ready !== true || movingCodex.has(id) || unconfirmedCodex.has(id)) return 'refused'
        mailNotTaken(id, 'codex-not-ready')
        return codexServerStartMail(id, text, beforeSend, later)
      },
      command: (id, text) => phoneAct(id, { kind: 'command', text }),
      context: contextOf,
      compactsIdle: () => compactsIdleClaude(savedSettings()),
      delegated: (id, plain) => delegated.asked(id, plain),
      // A Codex chat takes a message into the turn under way, as its chat's send does: no window
      // needed. So does Claude Code, as it does one a person sends while it works: written to its
      // stream as a chat, typed into its input box (by the window) in a terminal.
      midTurn: (id) => codexServerTurnUnderWay(id) || parseState(appState())?.sessions.find((s) => s.id === id)?.vendor === 'claude',
      steer: (id, text, later) => {
        if (isCodexServerSession(id)) return codexServerSteer(id, text, later)
        if (isStreamSession(id)) return Promise.resolve(streamSend(id, text, []) ? 'taken' : 'refused')
        // Taken once the window has seen it sent from the input box. Its input box not free just now
        // (someone's words in it, a screen of its own over it): tried again a while later, as it
        // works on. Its turn over, or its agent gone before Enter: as usual. Typed in, never seen
        // sent: never given again.
        let why: MailNotNow | undefined
        return actInWindow(id, { kind: 'mail', text, midTurn: true }, INTO_TURN_ACT_MS, (w) => (why = w)).then((ok) =>
          ok === true ? 'taken' : ok === 'unsure' ? 'left' : why && why !== 'not-at-rest' ? 'later' : 'refused',
        )
      },
      // Only windows that can be seen: one folded to the tray is open still, but shows nothing.
      shownWorkbenches: () => openWindows().flatMap((w) => (w.workbenchId && w.win.isVisible() && !w.win.isMinimized() ? [w.workbenchId] : [])),
    },
    join(app.getPath('userData'), 'held-messages.json'),
  )
  setHostHookHandlers(hookHandlers)
  // A session the host left running runs on before any window takes it up (a tab behind another,
  // a workbench not shown): its status is known as it is, and marks it as a running one's does.
  onFoundStatus((id, status) => {
    if (ptys.has(id)) return
    const before = statuses.get(id)?.status ?? 'not-started'
    statuses.set(id, status)
    send('agent:status', id, status.status, status.source)
    noteWorking(id, status.status)
    noteStatus(id, before, status.status)
    mailStatusChanged(id, status.status)
  })
  grokHook = hookHandlers.event
  removeOldGrokHooks()
  try {
    cliBinDir = installCli(app.getPath('userData'), process.platform)
    guidePluginDir = installGuidePlugin(app.getPath('userData'))
  } catch (err) {
    console.error('Could not install the oyakata command:', err)
  }
  onApprovals({
    request: (request) => {
      send('approval:request', request)
      mobileApproval({ kind: 'approval', request })
    },
    cleared: (id, sessionId) => {
      send('approval:cleared', id, sessionId)
      mobileApproval({ kind: 'approval-cleared', id, sessionId })
    },
  })
  initSessionHost({
    dataDir: app.getPath('userData'),
    script: join(__dirname, 'host.js'),
    runtime: process.env.OYAKATA_HOST_RUNTIME === '0' ? null : electronRuntime(process.execPath, process.versions.electron),
    home: hostHome(),
    ptyDir: ptyFolder(),
    linkRuntime: !app.isPackaged,
  })
  const hostFound = prepareSessionHost()
  // What was held for sessions when the app last went goes to them once the app knows which the
  // host runs still (or that it could not find out): till then nothing held is typed in or written.
  void hostFound.then(restoreHeldMail, restoreHeldMail)
  oldSettingsCleared = hostFound.then(async (ids) => {
    const keep = new Set(ids.map((id) => sessionHooksDir(id)))
    try {
      for (const dir of existsSync(hooksDir()) ? readdirSync(hooksDir()) : []) {
        if (!keep.has(join(hooksDir(), dir))) removeQuietly(join(hooksDir(), dir))
      }
    } catch (err) {
      console.warn('Oyakata could not clear old session settings:', err)
    }
    // No session host to run the hooks' endpoint: the app runs its own.
    if (hostHookKeys()) return
    try {
      ownHookServer = await startHookServer(hookHandlers.event, hookHandlers.permission, hookHandlers.statusLine, hookHandlers.cli)
    } catch (err) {
      // Sessions still run; they just report no status beyond running and exited.
      console.error('Could not start the status hook server:', err)
    }
  })
  startAttention({
    looking: (id) => {
      const terminal = terminalWindows.get(id)
      return (terminal !== undefined && inFront(terminal.win)) || openWindows().some((w) => workbenchShowsSession(w, id) && inFront(w.win))
    },
    notify: showNotification,
    sound: () => {
      if (hiddenWindow) {
        const tested = globalThis as { oyakataTestNotificationSounds?: number }
        tested.oyakataTestNotificationSounds = (tested.oyakataTestNotificationSounds ?? 0) + 1
      } else shell.beep()
    },
    changed: attentionChanged,
    language: () => uiLanguage,
  })
  startUsage(app.getPath('userData'), (list) => send('usage:changed', list))
  watchClaudeNames((names) => send('claude:names', names))
  watchCodexNames((names) => send('codex:names', names))
  cleanAttachments(app.getPath('userData'))
  void draftAttachments.prune().catch(() => {})
  initMobile({
    userData: app.getPath('userData'),
    pageDir: join(__dirname, '../renderer'),
    onDevices: () => send('mobile:devices-changed'),
    snapshot: phoneSnapshot,
    hooks: {
      watchChat: (key, sessionId, from, sendEntries) => {
        const s = parseState(appState())?.sessions.find((x) => x.id === sessionId)
        if (!s || (s.vendor !== 'claude' && s.vendor !== 'codex') || !s.vendorSessionId) return false
        return watchChat(key, s.vendor, s.vendorSessionId, sendEntries, from, () => sessionFolders.get(sessionId))
      },
      unwatchChat: (key) => unwatchChat(key),
      act: phoneAct,
      pendingApprovals: () => pendingApprovals(),
      answerApproval: (id, answer) => {
        const asked = pendingApprovals().find((r) => r.id === id)
        const ok = answerApproval(id, answer)
        // Answered from the phone: the session's status takes it, as from the app's chat.
        if (ok && asked) ptys.get(asked.sessionId)?.approvalAnswered()
        return ok
      },
      chatsShown: (deviceId, ids) => {
        if (ids.length) phoneChats.set(deviceId, ids)
        else phoneChats.delete(deviceId)
        chatsShownChanged()
      },
    },
    // A test run never asks the real Tailscale, nor changes it: it has the one it is given (or none).
    ...(hiddenWindow ? { testTailscale: testTailscaleState() } : {}),
  })
  if (savedSettings().mobile) void startMobile(mobilePort())
  registerIpc()
  // Each page is told when the tasks or their runs change.
  startScheduledTasks(app.getPath('userData'), startScheduledRun, (sessionId) => workingNow.has(sessionId), () => {
    for (const w of openWindows()) w.win.webContents.send('scheduled:changed')
  })
  // The windows open when the app last went, each where it was, showing its workbench.
  for (const k of windowsToOpen()) createWindow(k.workbenchId, { place: k })
  if (closesToTray) {
    void startTray({ title: baseWindowTitle, open: showWindow, quit: () => app.quit() }, hiddenWindow)
  }
  const saved = savedSettings()
  startUpdater((status) => send('update:status', status), saved.updateFolder, installsUpdatesOnQuit(saved))
  startKeepAwake(keepAwakeMode(saved), (id) => ptys.has(id), (status) => send('awake:status', status))
  app.on('activate', () => showWindow())
  desktopStarted = true
  void drainClaudeResumeRequests()
})

/**
 * Quitting stops every agent. When one is working (as its hooks say), the page asks once
 * whether to stop it; it says it is asking, or a page that does not answer (stuck, gone)
 * would keep the app from quitting, so without that word in a few seconds the app quits.
 */
let quitAgreed = false
let quitAsked = false
const QUIT_ASK_WAIT_MS = 3_000
let quitAskTimer: ReturnType<typeof setTimeout> | null = null

function confirmDiscardFileEdits(w: BrowserWindow): boolean {
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), 'Discard unsaved file edits?']
    return !test.oyakataTestMainSayNo
  }
  const ja = uiLanguage === 'ja'
  return dialog.showMessageBoxSync(w, {
    type: 'question',
    message: ja ? '未保存のファイルの変更を破棄しますか？' : 'Discard unsaved file edits?',
    buttons: ja ? ['キャンセル', '破棄'] : ['Cancel', 'Discard'],
    defaultId: 0,
    cancelId: 0,
  }) === 1
}

/** Ask before stopping the host or starting an update, while cancelling still keeps everything running. */
function allowDiscardOnQuit(): boolean {
  const draft = openWindows().find((entry) => entry.hasFileEdits)
  if (!draft) return true
  showWindow(draft.win)
  return confirmDiscardFileEdits(draft.win)
}

function finishFileSaves(entry: AppWindow): void {
  const saves = entry.fileSaves
  entry.fileSaves = undefined
  saves?.finish()
}

let quitWaitingForFileSaves = false

/** Wait for the renderer to report the final draft state before offering to discard it. */
function quitAfterFileSaves(quit: () => void): void {
  if (quitAgreed || quitWaitingForFileSaves) return
  const saves = openWindows().flatMap((entry) => entry.fileSaves ? [entry.fileSaves.done] : [])
  if (saves.length) {
    quitWaitingForFileSaves = true
    void Promise.all(saves).then(() => {
      quitWaitingForFileSaves = false
      quitAfterFileSaves(quit)
    })
    return
  }
  if (!allowDiscardOnQuit()) {
    forgetQuitQuestion()
    return
  }
  quitAgreed = true
  quit()
}

function quitNow(): void {
  quitAfterFileSaves(() => app.quit())
}

function askToQuit(): void {
  // No page to ask (the window folded, or its page gone), or several windows (each page knows
  // the sessions it draws, the main process all of them): asked here, from the statuses.
  const open = openWindows()
  const w = open.length === 1 ? open[0]!.win : null
  if (!w || w.webContents.isCrashed()) return askHere()
  if (quitAsked) return
  quitAsked = true
  quitAskTimer = setTimeout(quitNow, QUIT_ASK_WAIT_MS)
  // A minimized window would hide the question.
  if (w.isMinimized()) w.restore()
  w.webContents.send('app:quit-asked')
}

/**
 * Quitting with no page to ask: when agents work (as their hooks say), the app asks itself, in
 * the page's words. A test run keeps the question in the app (globalThis.oyakataTestMainQuestions)
 * and is answered no while globalThis.oyakataTestMainSayNo is set.
 */
function askHere(): void {
  const n = [...statuses.values()].filter((s) => s.source === 'hooks' && (s.status === 'working' || s.status === 'needs-approval' || s.status === 'background')).length
  if (!n) return quitNow()
  if (quitAsked) return
  quitAsked = true
  const ja = uiLanguage === 'ja'
  const message = ja
    ? `${n} 件のセッションが作業中です。それでも終了しますか？いったん止まり、次に親方を起動したときに、続きを頼みます。`
    : n === 1
      ? '1 session is working. Quit anyway? It stops now, and is asked to go on when Oyakata starts again.'
      : `${n} sessions are working. Quit anyway? They stop now, and are asked to go on when Oyakata starts again.`
  const answered = (yes: boolean) => {
    quitAsked = false
    if (yes) quitNow()
  }
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), message]
    return answered(!test.oyakataTestMainSayNo)
  }
  void dialog
    .showMessageBox({ type: 'question', message, buttons: ja ? ['終了', 'キャンセル'] : ['Quit', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true })
    .then((r) => answered(r.response === 0), () => answered(false))
}

/** The page went away or loaded again while it asked: its answer will not come. */
function forgetQuitQuestion(): void {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  quitAsked = false
}

// The page is about to ask: the app waits for the answer, and the window, which may be closed
// to its icon, comes back to show the question.
ipcMain.handle('app:quit-asking', () => {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  showWindow()
})
ipcMain.on('app:quit-answer', (_e, answer: unknown) => {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  quitAsked = false
  if (answer === true) quitNow()
})

/** How long quitting waits for the session host to end (an update may be installed next). */
const HOST_END_WAIT_MS = 5_000
/**
 * Restarting to update leaves the session host running (see update:restart) for this long, for the
 * new version to take its sessions up; if none comes (the update failed), it ends with them.
 */
const UPDATE_HOST_WAIT_MS = 15 * 60_000
/** Tests: quitting leaves the session host and its terminals running, to be found again. */
let keepSessionsOnQuit = process.env.OYAKATA_KEEP_SESSIONS === '1'
/** The session host has been told it stays (see keepSessionsOnQuit and update:restart). */
let hostLeft = false

// A hidden check can be killed before it closes Electron. Losing its private
// connection also catches an owner that exited before this app finished starting.
const ownerPort = Number(process.env.OYAKATA_E2E_OWNER_PORT)
const ownerId = process.env.OYAKATA_E2E_OWNER_ID
if (isFirstInstance && hiddenWindow && process.env.OYAKATA_USER_DATA && ownerId && Number.isInteger(ownerPort) && ownerPort > 0 && ownerPort <= 65535) {
  const owner = createConnection({ host: '127.0.0.1', port: ownerPort })
  // The OS may already have given the port to another listener, including one
  // that never answers. Only the original check can identify this connection.
  const deadline = setTimeout(() => owner.destroy(), 10_000).unref()
  let received = ''
  owner.setEncoding('utf8')
  const identify = (part: string): void => {
    received += part
    if (received === ownerId) {
      clearTimeout(deadline)
      owner.off('data', identify)
    } else if (!ownerId.startsWith(received)) owner.destroy()
  }
  owner.on('data', identify)
  owner.on('error', () => {}) // A failed connection also emits close.
  owner.once('close', () => {
    clearTimeout(deadline)
    keepSessionsOnQuit = false
    quitAgreed = true
    setTimeout(() => app.exit(1), HOST_END_WAIT_MS + 5_000).unref()
    app.quit()
  })
  owner.unref()
}

app.on('before-quit', (e) => {
  if (!isFirstInstance) return
  if (!quitAgreed) {
    e.preventDefault()
    askToQuit()
    return
  }
  // Before the sessions stop, or are left to the host: what is held for them waits for the next start.
  keepMailForNextStart()
  // A write of the state still on its way finishes first, so the one made as the app quits is
  // the last (an earlier one put in place after it would undo what came since). What is not
  // written yet is written then.
  if (stateWriting) {
    e.preventDefault()
    if (stateTimer) clearTimeout(stateTimer)
    stateTimer = null
    void stateWriting.then(() => app.quit())
    return
  }
  const draftWrites = draftAttachments.flushing()
  if (draftWrites) {
    e.preventDefault()
    void draftWrites.then(() => app.quit())
    return
  }
  // Left running for the next start (only in tests for now): its terminals, and their settings
  // files, stay. Quitting goes on once the host has been told.
  if (keepSessionsOnQuit && !hostLeft) {
    e.preventDefault()
    hostLeft = true
    void leaveSessionHost(null).then(() => app.quit())
    return
  }
  if (hostLeft) {
    // The host's endpoint stays with it: the Grok relay's note of it too.
    writeStateNow()
    stopTray()
    ptys.clear()
    releaseAll()
    ownHookServer?.close()
    stopAllCodexWatches()
    stopWatchingClaudeNames()
    stopWatchingCodexNames()
    unwatchAllChats()
    stopUpdater()
    stopKeepAwake()
    stopAsks()
    stopHiddenRuns()
    return
  }
  // The session host ends first: an update installed on quitting must not find the app's
  // files held by it. Quitting goes on once it has ended (or after a few seconds).
  if (sessionHostRunning()) {
    e.preventDefault()
    void stopSessionHostAndWait(HOST_END_WAIT_MS).then(() => app.quit())
    return
  }
  writeStateNow()
  stopTray()
  for (const p of ptys.values()) p.kill()
  ptys.clear()
  releaseAll()
  ownHookServer?.close()
  stopAllCodexWatches()
  stopWatchingClaudeNames()
  stopWatchingCodexNames()
  unwatchAllChats()
  stopUpdater()
  stopKeepAwake()
  stopAsks()
  stopHiddenRuns()
  stopMobile()
  stopScheduledTasks()
  removeQuietly(hooksDir())
})

app.on('window-all-closed', () => {
  // A window folded by its icon: the app runs on with none.
  if (closesToTray) return
  if (process.platform !== 'darwin') app.quit()
})
