import { app, BrowserWindow, dialog, powerMonitor, protocol, session, shell } from 'electron'
// First of the app's own: every handler set up after it hears only the app's page.
import './ipcGuard'
// It counts the window's calls to every handler set up after it.
import { startProfile } from './debugProfile'
import { registerIpc } from './ipc/appIpc'
import { mobilePort } from './mainContext'
import { CHAT_IMAGE_SCHEME, pruneChatImages, serveChatImage, setChatImageFolder } from './chatImages'
import { MEDIA_SCHEME } from './mediaPreview'
import { keepOffOtherComputers } from './otherComputerFiles'
import { appendFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import {
  applyStatePatch,
  createInitialState,
  diffState,
  hasChatView,
  paneHolding,
  resumePastConversation,
  savedState,
  sessionOfConversation,
  parseState,
  mobileSnapshot,
  mobileItemAsks,
  mobileItemsDone,
  mobileItemDone,
  doneGist,
  itemAsks,
  itemsDoneUnseen,
  botWorkShown,
  newId,
  type Item,
  phoneMayMarkRead,
  projectFolder,
  quickCommandsFor,
  vendorCommand,
  mobileStartFolder,
  PHONE_SAYS,
  PHONE_START_TASK_ID,
  type MobileSnapshot,
  type MailNotNow,
  type AppState,
  type Session,
  conversationIdFromHook,
  devDataFolderName,
  installsUpdatesOnQuit,
  updateChannelOf,
  updateModeOf,
  compactsIdleClaude,
  isNetworkPath,
  keepAwakeMode,
  subagentDescription,
  subagentMetaPath,
  isWorkbenchColor,
  sessionsInLayout,
} from '@oyakata/core'
import { noteSubagentRecord } from './subagentRecords'
import { logsFolder, startLog } from './appLog'
import { watchMainThread } from './mainThreadWatch'
import type { AgentEvent, TailscaleState } from '../shared/api'
import { SubagentEnds } from '../shared/subagentEnds'
import { cleanAttachments } from './attachments'
import { DraftAttachments } from './draftAttachments'
import { actInWindow, ANSWER_START_MS, INTO_TURN_ACT_MS, phoneAct, startBotWork, startScheduledRun } from './pageActs'
import { readOlderChat, readToolDetail, unwatchChat, watchChat } from './chatWatch'
import { answerApproval, describeApprovalAgent, forgetApprovalAgent, holdApproval, noteApprovalAgent, onApprovals, pendingApprovals, releaseSession, SETTLING_EVENTS } from './approvals'
import { holdSecret, secretFolderName, setupSecrets, sweepSecrets } from './secrets'
import { browserCommand, requestTab, setupAgentBrowser, browserFolderName, sweepBrowserPictures } from './agentBrowser'
import { repositoryRoot, startMadeWorktrees, worktreeOf } from './worktrees'
import { agentEndedHere, runsHere } from './sessionRuntime'
import { cliTokensDir, contextOf, forgetEndedCliTokens, hookSetup, hooksDir, onStatusLine, removeOldGrokHooks, removeQuietly, sessionHooksDir } from './sessionHooks'
import { HTML_SCHEME } from './htmlPreview'
import { findPastClaudeConversation } from './history'
import { checkedClaudeResumeId, claudeConversationInUse, claudeResumeArg } from './claudeResume'
import { stopWatchingCodexSession } from './codexSessions'
import { startHookServer } from '../host/hookServer'
import { startTelemetry } from './telemetry'
import { proxyFromEnv } from './proxyFromEnv'
import { startKeepAwake } from './keepAwake'
import { delegated, noteStatus, notifyItemAsk, sendPhoneLine, setUnread, startAttention, turnEndedAt } from './attention'
import { handleCli, installCli, installGuidePlugin } from './cli'
import { inventoryCommand } from './cliInventory'
import { shownLines, terminalReadCommand } from './terminalRead'
import { mailCompacting, mailNotTaken, mailOnItsWay, mailStatusChanged, botWatchesRemoved, restoreBotWatches, restoreHeldMail, sessionStarted, sessionsCommand, startSessionMail } from './sessionMail'
import { watchClaudeNames } from './claudeNames'
import { watchCodexNames } from './codexNames'
import { codexTurnEnded, startUsage, usageOf } from './usage'
import { startScheduledTasks } from './scheduledTasks'
import { allItems, answerKeptItem, cancelBotItems, itemAnswerSent, itemAnswerStarting, itemsSessionStartedWork, keptItemsGiven, onItemsChanged, seeKeptItem, startItems } from './items'
import { listBots, onBotRemoved, pauseBot, setBotWorkSession, startBots, stopBotLooking } from './bots'
import { botWakesRemoved, startBotWakes, tellBot } from './botWakes'
import { pullRequestWatchesRemoved, startPullRequestWatches } from './pullRequestWatching'
import { lookAroundOnce, stopLookAround } from './lookAround'
import { stopMemoryTidy, tidyMemoryOnce } from './memoryTidy'
import { agentInstalled } from './agentPresence'
import { initMobile, mobileApproval, mobileChanged, mobilePaired, mobilePush, mobilePushItem, mobileStatus, startMobile } from './mobile'
import { initRelay, relayAfterSleep, relayPhonesChanged, relayStatus, setRelay } from './relay'
import { keepWindowsAway, windowsToOpen } from './windowPlace'
import { OPENED_AT_LOGIN_ARG, openedAtLogin } from './openAtLogin'
import { phoneChanges } from './phoneChanges'
import { phoneCommit } from './phoneCommit'
import { phoneFile, phoneFolder } from './phoneFiles'
import { startTray } from './tray'
import { startUpdater } from './updater'
import {
  foundTerminalOutput,
  writeFoundTerminal,
  hostHookKeys,
  hostReads,
  initSessionHost,
  prepareSessionHost,
  foundTerminal,
  onFoundStatus,
  setHostHookHandlers,
  stopSessionHostForUninstall,
  type HookHandlers,
} from './sessionHost'
import { electronRuntime } from './hostFiles'
import { takeLoginShellEnv } from './loginShellEnv'
import { isStreamSession, streamSend, streamStillAsks } from './claudeStreamSessions'
import { chatKind } from './sessionKind'
import {
  codexServerStartMail,
  codexServerSteer,
  codexServerTurnUnderWay,
  isCodexServerSession,
} from './codexAppServerSessions'
import {
  claudeSessions,
  codexSessions,
  leadWindow,
  movingSessions,
  exitedSessions,
  openWindows,
  ptys,
  send,
  sendStatePatch,
  sessionFolders,
  statuses,
  terminalWindows,
  unconfirmedCodex,
  isDevBuild,
  productName,
  baseWindowTitle,
  hiddenWindow,
  closesToTray,
  PHONE_ACT_MS,
  phoneUnsentAt,
  say,
  ui,
} from './mainContext'
import { inFront, workbenchShowsSession, chatsShownChanged, phoneChats, turnInFront } from './viewers'
import { playChosenSound } from './notificationSound'
import { createWindow, showNotification, showSessionWhenUp, showWindow } from './windowManager'
import { registerQuitCleanup } from './quit'
import {
  appState,
  attentionChanged,
  keepState,
  noteWorking,
  onWorkStarted,
  savedSettings,
  sessionById,
  workingNow,
  sessionAccountFolder,
} from './appState'
import { lastAnswer } from './sessionRead'
import { discoveredCommands, folderFiles } from './composerSources'
import { acpCommands } from './acpSessions'
import { streamCommands } from './claudeStreamSessions'

// Development and test hooks:
//   OYAKATA_USER_DATA    use a separate data folder (keeps tests away from your real state)
//   OYAKATA_SCREENSHOT   save a PNG of the window a few seconds after load, then quit
//   OYAKATA_SCREENSHOT_CLICK  before the screenshot, click the button with this exact label
//   OYAKATA_STATUS_SOURCE=activity  skip status hooks and estimate status from terminal activity
//   OYAKATA_KEEP_SESSIONS=1  quitting leaves the session host and its terminals running, to be found again
//   OYAKATA_HOST_SCRIPT=<file>  the session host started is this one, an earlier version's say, not this build's own
//   OYAKATA_HOST_AS_INSTALLED=1  go on with a session host of an earlier version as an installed app does (see hostRenewal.ts)
//   OYAKATA_HOST_RUNTIME=0   the session host runs on the app's own runtime, from its files (as on a system it makes no copy for)
//   OYAKATA_HIDDEN=1     automated tests: the window stays invisible, out of the taskbar, and never takes focus;
//                        copying keeps the text in the app (globalThis.oyakataTestClipboard), never on the computer's clipboard;
//                        no icon is put in the notification area (globalThis.oyakataTestTray stands in for it)

/**
 * A development build has its own name and data folder, so it can run beside
 * an installed Oyakata without touching its state. Only one Oyakata runs per
 * data folder; a second launch focuses the first one. Each checkout has its
 * own data folder, so builds from two worktrees run side by side.
 */
app.setName(productName)
if (process.env.OYAKATA_USER_DATA) app.setPath('userData', process.env.OYAKATA_USER_DATA)
else if (isDevBuild) app.setPath('userData', join(app.getPath('appData'), devDataFolderName(app.getAppPath())))
// A proxy named in the environment (as a company's often is on Windows, where Electron reads only the
// system's settings): the app's own network use goes by it too. A switch given on the command line wins.
const envProxy = app.commandLine.hasSwitch('proxy-server') ? null : proxyFromEnv(process.env)
if (envProxy) {
  app.commandLine.appendSwitch('proxy-server', envProxy.server)
  if (envProxy.bypass) app.commandLine.appendSwitch('proxy-bypass-list', envProxy.bypass)
  const { login } = envProxy
  if (login) app.on('login', (event, _contents, _details, auth, callback) => {
    if (!auth.isProxy) return
    event.preventDefault()
    callback(login.username, login.password)
  })
}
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

// A test run asked to (OYAKATA_NO_GPU=1, set by the gate while a person is at the computer) draws in
// software, so the graphics card stays the person's. Otherwise it draws as the app does for real.
if (hiddenWindow && process.env.OYAKATA_NO_GPU === '1') app.disableHardwareAcceleration()
// macOS moves off-screen windows back onto the display. Before any test window is shown
// (including terminals and windows made by the checks), let it paint without covering
// the desktop or intercepting clicks. Playwright still sends input directly to the page.
if (hiddenWindow && process.platform === 'darwin') {
  app.on('browser-window-created', (_event, window) => {
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
  })
}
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

/** A session whose chat a phone can read, with its conversation; null for any other. */
function phoneChatOf(sessionId: string): { vendor: 'claude' | 'codex'; vendorSessionId: string } | null {
  const s = sessionById(sessionId)
  return s && (s.vendor === 'claude' || s.vendor === 'codex') && s.vendorSessionId ? { vendor: s.vendor, vendorSessionId: s.vendorSessionId } : null
}

/**
 * The computer's name, as a phone's page shows it. A check's screenshots can be seen by anyone (on
 * the GitHub runner) and would show the name of the computer they were taken on: a check gets one made up.
 */
const computerName = () => (hiddenWindow ? 'Test PC' : hostname())

/**
 * Whether each folder a phone may start in is in a Git repository (so it can offer a new worktree), found
 * once a folder, off the thread that builds what a phone is shown, and told to the phones when it is known.
 */
const gitFolders = new Map<string, boolean>()
const gitFolderChecks = new Set<string>()
function markGitFolders(folders: { path: string; git?: true }[]): void {
  for (const folder of folders) {
    const known = gitFolders.get(folder.path)
    if (known) folder.git = true
    else if (known === undefined && !gitFolderChecks.has(folder.path)) {
      gitFolderChecks.add(folder.path)
      void repositoryRoot(folder.path)
        .then((root) => gitFolders.set(folder.path, root !== null))
        .catch(() => gitFolders.set(folder.path, false))
        .finally(() => {
          gitFolderChecks.delete(folder.path)
          if (gitFolders.get(folder.path)) mobileChanged()
        })
    }
  }
}

/** What a phone is shown: the sessions as the state has them, with their status here. */
function phoneSnapshot(): MobileSnapshot {
  const state = parseState(appState())
  if (!state) return { sessions: [], language: ui.language, start: { folders: [], agents: [] }, ...PHONE_SAYS }
  const shown = mobileSnapshot(state, (id) => statuses.get(id)?.status ?? 'not-started', ui.language)
  markGitFolders(shown.start.folders)
  // A bot's work conversation is listed only while it asks the person's permission: then it is their turn, and its note opens it.
  const botWork = new Set(listBots().flatMap((b) => (b.workSessionId ? [b.workSessionId] : [])))
  shown.sessions = shown.sessions.filter((s) => !botWork.has(s.id) || botWorkShown(s.status))
  for (const s of shown.sessions) if (phoneUnsentAt.has(s.id)) s.unsentAt = phoneUnsentAt.get(s.id)
  const asks = mobileItemAsks(allItems(), (id) => state.sessions.find((s) => s.id === id)?.title)
  const { done, rest } = mobileItemsDone(allItems())
  return { ...shown, computer: { name: computerName(), version: app.getVersion() }, ...(asks.length ? { asks } : {}), ...(done.length ? { done } : {}), ...(rest.length ? { doneRest: rest } : {}) }
}

/** The items' questions, and the items done for the person, the phones were told of, so each new one is told once (see mobilePushItem). */
const pushedAsks = new Set<string>()
const doneKey = (item: Item) => `done ${item.n} ${item.closedAt}`
function itemsChangedForPhones(items: readonly Item[]): void {
  mobileChanged()
  const now = new Set<string>()
  for (const { n, title, ask } of itemAsks(items)) {
    const key = `${n} ${ask.at}`
    now.add(key)
    if (!pushedAsks.has(key)) {
      mobilePushItem({ n, title, body: ask.question })
      notifyItemAsk({ n, title, question: ask.question, askedBy: ask.by })
    }
  }
  for (const item of itemsDoneUnseen(items)) {
    const key = doneKey(item)
    now.add(key)
    const ja = ui.language === 'ja'
    if (!pushedAsks.has(key)) mobilePushItem({ n: item.n, title: ja ? `完了：${item.title}` : `Done: ${item.title}`, body: item.result ? doneGist(item.result).text : ja ? '完了しました' : 'It is done.' })
  }
  pushedAsks.clear()
  for (const key of now) pushedAsks.add(key)
}

/**
 * A subagent the agent stopped sends no `SubagentStop`: the agent is told in its record instead.
 * Per session, the subagents that started and the record where the news of them comes.
 */
const watchedSubagents = new Map<string, { ends: SubagentEnds; running: Set<string> }>()

function noteSubagentStarted(sessionId: string, agentId: string, transcriptPath: string): void {
  if (!isAbsolute(transcriptPath) || isNetworkPath(transcriptPath)) return
  let w = watchedSubagents.get(sessionId)
  if (!w || w.ends.path !== transcriptPath) {
    w = { ends: new SubagentEnds(transcriptPath), running: new Set() }
    watchedSubagents.set(sessionId, w)
  }
  w.running.add(agentId)
}

/** Whatever the session's hooks say next, the record may now tell of a subagent that ended. */
function stopEndedSubagents(sessionId: string): void {
  const w = watchedSubagents.get(sessionId)
  if (!w?.running.size) return
  for (const agentId of w.ends.take()) {
    if (!w.running.delete(agentId)) continue
    forgetApprovalAgent(sessionId, agentId)
    send('agent:event', { name: 'SubagentStop', sessionId, agentId } as AgentEvent)
  }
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
      if (description) {
        describeApprovalAgent(sessionId, agentId, description)
        return send('agent:child-described', sessionId, agentId, description)
      }
    } catch {
      // Not written yet.
    }
  }
}

/**
 * Where the session host's copies go (see hostFiles.ts): for the app installed on Windows, beside
 * its other folders in the user's local app data, outside the installation folder; else (on macOS
 * and Linux, a development build, a test run) in the app's data folder.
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
protocol.registerSchemesAsPrivileged([
  { scheme: HTML_SCHEME, privileges: { standard: true, secure: true } },
  { scheme: CHAT_IMAGE_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } },
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
])


const resumeRequests: (string | null)[] = launchResume ? [launchResume.id] : []
let desktopStarted = false
let resuming = false

function resumeProblem(en: string, ja: string): void {
  const message = say(en, ja)
  console.warn(message)
  if (hiddenWindow) {
    const tests = globalThis as { oyakataTestResumeProblems?: string[] }
    tests.oyakataTestResumeProblems = [...(tests.oyakataTestResumeProblems ?? []), message]
    return
  }
  void dialog.showMessageBox({ type: 'info', message })
}

// A file tab can be in front of the session, so the visible sessions alone are not enough.
function windowHoldingSession(state: AppState | null, sessionId: string) {
  if (!state) return
  const holders = new Set(state.workbenches.filter((w) => paneHolding(w.layout, sessionId)).map((w) => w.id))
  return openWindows().find((w) => w.workbenchId !== null && holders.has(w.workbenchId))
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
    resumeProblem('That local Claude Code conversation could not be found.', `その Claude Code の会話はこの ${process.platform === 'darwin' ? 'Mac' : 'PC'} 上に見つかりませんでした。`)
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
  // Only the session is added here; which tab shows it is the page's, as for a notification
  // clicked. A tab put in a workbench's layout here could cross the layout a page sends as it
  // loads (a draft pruned), and the page's layout, taken whole, left the session in no tab.
  const patch = diffState(parsed ? savedState(parsed) : raw, savedState(resumed.state))
  if (patch) {
    keepState(applyStatePatch(raw, patch))
    sendStatePatch(patch)
  }
  // The window showing a workbench that holds it, else the leading one (made again when folded).
  const holding = windowHoldingSession(state, sessionId)
  showWindow(holding?.win)
  const destination = holding ?? openWindows()[0]
  if (destination) showSessionWhenUp(destination, sessionId)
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

app.on('second-instance', (_event, args, _cwd, data) => {
  // Opened at login while already running (signed out and in again quickly): it stays as it is.
  if (uninstalling || args.includes(OPENED_AT_LOGIN_ARG)) return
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
  // Before any window: what a reply shows never reaches another computer's files. It is the
  // session's one request listener: no other may be set for it (it would replace this one).
  keepOffOtherComputers(session.defaultSession, app.getAppPath())
  // Old images are removed once the app has settled, out of the way of its start.
  setTimeout(() => pruneChatImages(), 60_000).unref()
  // What the sessions run runs in a process of its own: a host left running when the app last went
  // is found again, or one is started now, so the first session need not wait. Settings files left
  // behind (by a crash, say) point at a port that no longer exists; those of the sessions a host
  // left running are their own still.
  // Where a session runs, for the commands that list terminals or read one.
  const recentOutput = (id: string) => ptys.get(id)?.recent() ?? foundTerminalOutput(id)
  const runningSession = (session: Session) => {
    const id = session.id
    if (!runsHere(id)) return undefined
    const terminal = ptys.has(id)
      ? chatKind(id) === null
      : !session.chatOnly
    return { folder: sessionFolders.get(id) ?? session.cwd, terminal }
  }
  const phoneTerminal = (id: string) => {
    const session = sessionById(id)
    return session && !session.draft && !session.archived && !hasChatView(session.vendor) && runningSession(session)?.terminal
  }
  // What comes to the endpoint for the agents' hooks, the session host's or the app's own.
  const hookHandlers: HookHandlers = {
    event: (event: AgentEvent) => {
      // Codex: once a hook names the conversation, the session-file search is not needed.
      if (conversationIdFromHook(event)) stopWatchingCodexSession(event.sessionId)
      // The session moved on, so a prompt still open in the chat was answered in the terminal.
      if (event.sessionId && SETTLING_EVENTS.has(event.name)) releaseSession(event.sessionId, { hooksOnly: true })
      if (event.name === 'Stop' && codexSessions.has(event.sessionId)) codexTurnEnded(sessionAccountFolder(event.sessionId))
      send('agent:event', event)
      if (event.name === 'PreCompact' && event.sessionId && !event.agentId) mailCompacting(event.sessionId)
      if (event.sessionId) ptys.get(event.sessionId)?.statusHook(event)
      if (event.sessionId && (event.name === 'Stop' || event.name === 'StopFailure')) streamStillAsks(event.sessionId)
      if (event.sessionId && !event.agentId) stopEndedSubagents(event.sessionId)
      if (event.sessionId && event.agentId && (event.name === 'SubagentStart' || (event.name === 'PermissionRequest' && event.agentType))) {
        noteApprovalAgent(event.sessionId, event.agentId, event.agentType ?? '')
      }
      if (event.name === 'SubagentStop' && event.sessionId && event.agentId) {
        watchedSubagents.get(event.sessionId)?.running.delete(event.agentId)
        forgetApprovalAgent(event.sessionId, event.agentId)
      }
      if (event.sessionId && event.name === 'SessionEnd') {
        watchedSubagents.delete(event.sessionId)
        forgetApprovalAgent(event.sessionId)
      }
      if (event.name === 'SubagentStart' && event.sessionId && event.agentId && event.transcriptPath) {
        noteSubagentStarted(event.sessionId, event.agentId, event.transcriptPath)
        noteSubagentRecord(event.sessionId, event.agentId, event.transcriptPath)
        void describeSubagent(event.sessionId, event.agentId, event.transcriptPath)
      }
    },
    permission: (sessionId, body, reply, gone) => {
      // A chat-only Codex gets its decision through JSON-RPC. Let its hook return immediately.
      if (isCodexServerSession(sessionId)) return false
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
          const target = request.kind === 'file-list' ? windowHoldingSession(parseState(appState()), sessionId)
            : request.kind === 'open-change' ? openWindows().find((w) => w.shown.has(sessionId)) : undefined
          const window = target?.win ?? leadWindow()
          if (!window) return false
          window.webContents.send('cli:request', id, sessionId, request)
          return true
        },
        agentEndedHere,
        (id) => sessionFolders.get(id) ?? (foundTerminal(id) ? sessionById(id)?.cwd : undefined),
        sessionsCommand,
        sessionStarted,
        (seconds) => startProfile(seconds, logsFolder(), () => BrowserWindow.getAllWindows().map((w) => w.webContents)),
        (request, home, from) => inventoryCommand(request, parseState(appState()), home, from, runningSession),
        holdSecret,
        browserCommand,
        (request) => terminalReadCommand(request, parseState(appState()), runningSession, recentOutput, hostReads),
      ),
  }
  startSessionMail(
    {
      state: () => (appState() as AppState | null) ?? null,
      // A terminal whose status is not told yet counts as idle: the window looks at its screen before
      // typing. One the session host left running, not taken up yet, runs as well: the window takes
      // it up to type in it.
      // A Codex chat its move has stopped does not run till that is over, whatever its process says.
      status: (id) => (runsHere(id) && !unconfirmedCodex.has(id) ? (statuses.get(id)?.status ?? 'running') : undefined),
      agentEnded: agentEndedHere,
      exited: (id) => exitedSessions.has(id),
      type: (id, text) => actInWindow(id, { kind: 'mail', text }, PHONE_ACT_MS, (why) => mailNotTaken(id, why)),
      startCodex: async (id, text, beforeSend, later) => {
        const ready = await actInWindow(id, { kind: 'mail', text: '', checkOnly: true }, PHONE_ACT_MS, (why) => mailNotTaken(id, why))
        if (ready !== true || movingSessions.has(id) || unconfirmedCodex.has(id)) return 'refused'
        mailNotTaken(id, 'codex-not-ready')
        return codexServerStartMail(id, text, beforeSend, later)
      },
      command: (id, text) => phoneAct(id, { kind: 'command', text }),
      context: contextOf,
      compactsIdle: () => compactsIdleClaude(savedSettings()),
      subagentsRunning: (id) => (watchedSubagents.get(id)?.running.size ?? 0) > 0,
      delegated: (id) => delegated.asked(id),
      // A Codex chat takes a message into the turn under way, as its chat's send does: no window
      // needed. So does Claude Code, as it does one a person sends while it works: written to its
      // stream as a chat, typed into its input box (by the window) in a terminal.
      midTurn: (id) => codexServerTurnUnderWay(id) || sessionById(id)?.vendor === 'claude',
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
    if (status.status === 'exited' && !runsHere(id)) exitedSessions.add(id)
    send('agent:status', id, status.status, status.source)
    noteWorking(id, status.status)
    noteStatus(id, before, status.status)
    mailStatusChanged(id, status.status, status.turnFailed)
  })
  hookSetup.grokHook = hookHandlers.event
  removeOldGrokHooks()
  try {
    hookSetup.cliBinDir = installCli(app.getPath('userData'), process.platform)
    hookSetup.guidePluginDir = installGuidePlugin(app.getPath('userData'))
  } catch (err) {
    console.error('Could not install the oyakata command:', err)
  }
  setupSecrets(() => join(app.getPath('userData'), 'secrets'), {
    // The session is the person's turn while the card is open, as with a question: marked in the
    // sidebar and tabs, and given back the status it had when the card goes.
    request: (request) => {
      send('secret:request', request)
      const before = statuses.get(request.sessionId)?.status ?? 'working'
      send('agent:status', request.sessionId, 'needs-approval', 'hooks')
      noteStatus(request.sessionId, before, 'needs-approval')
    },
    cleared: (id, sessionId) => {
      send('secret:cleared', id, sessionId)
      const now = statuses.get(sessionId)
      if (!now) return
      send('agent:status', sessionId, now.status, now.source)
      noteStatus(sessionId, 'needs-approval', now.status)
    },
  })
  setupAgentBrowser({
    folder: () => join(app.getPath('userData'), 'agent-browser'),
    openTab: (sessionId, url) => {
      const window = (openWindows().find((w) => w.shown.has(sessionId))?.win ?? leadWindow())?.webContents
      return window ? requestTab(window, sessionId, url) : Promise.resolve(null)
    },
    // The session is the person's turn while the card is open, as with a secret.
    card: {
      request: (request) => {
        send('browser-access:request', request)
        const before = statuses.get(request.sessionId)?.status ?? 'working'
        send('agent:status', request.sessionId, 'needs-approval', 'hooks')
        noteStatus(request.sessionId, before, 'needs-approval')
      },
      cleared: (id, sessionId) => {
        send('browser-access:cleared', id, sessionId)
        const now = statuses.get(sessionId)
        if (!now) return
        send('agent:status', sessionId, now.status, now.source)
        noteStatus(sessionId, 'needs-approval', now.status)
      },
    },
  })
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
    script: process.env.OYAKATA_HOST_SCRIPT || join(__dirname, 'host.js'),
    runtime: process.env.OYAKATA_HOST_RUNTIME === '0' ? null : electronRuntime(process.execPath, process.versions.electron),
    home: hostHome(),
    ptyDir: ptyFolder(),
    linkRuntime: !app.isPackaged,
    installed: app.isPackaged || process.env.OYAKATA_HOST_AS_INSTALLED === '1',
  })
  const hostFound = prepareSessionHost()
  // What was held for sessions when the app last went goes to them once the app knows which the
  // host runs still (or that it could not find out): till then nothing held is typed in or written.
  void hostFound.then(restoreHeldMail, restoreHeldMail)
  hookSetup.oldSettingsCleared = hostFound.then(async (ids) => {
    const keep = new Set(ids.map((id) => sessionHooksDir(id)))
    try {
      for (const dir of existsSync(hooksDir()) ? readdirSync(hooksDir()) : []) {
        if (!keep.has(join(hooksDir(), dir))) removeQuietly(join(hooksDir(), dir))
      }
    } catch (err) {
      console.warn('Oyakata could not clear old session settings:', err)
    }
    forgetEndedCliTokens()
    // The pictures an agent took of pages go with their session, also one that ended unseen.
    const running = new Set(ids.map(browserFolderName))
    sweepBrowserPictures((name) => running.has(name))
    // The files of secrets an agent asked for stay a day at most, and go with their session.
    const sweepSecretFiles = () => {
      const state = parseState(appState())
      if (!state) return
      const known = new Set(state.sessions.map((s) => secretFolderName(s.id)))
      sweepSecrets((name) => known.has(name))
    }
    sweepSecretFiles()
    setInterval(sweepSecretFiles, 60 * 60_000).unref()
    // No session host to run the hooks' endpoint: the app runs its own.
    if (hostHookKeys()) return
    try {
      hookSetup.ownHookServer = await startHookServer(hookHandlers.event, hookHandlers.permission, hookHandlers.statusLine, hookHandlers.cli, cliTokensDir())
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
    turnShown: turnInFront,
    announce: (changes) => {
      // Every workbench sees the same statuses. Only the foreground window should speak.
      const front = openWindows().find(w => inFront(w.win))
      if (!front) return
      const visible = changes.filter(change => change.reason === 'needs-you' ||
        !listBots().some(bot => bot.workSessionId === change.sessionId))
      if (visible.length) front.win.webContents.send('attention:announce', visible)
    },
    // Take the phone's snapshot after noteStatus has applied the new unread mark.
    push: (note) => queueMicrotask(() => mobilePush(note)),
    sound: () => {
      if (playChosenSound()) return
      if (hiddenWindow) {
        const tested = globalThis as { oyakataTestNotificationSounds?: number }
        tested.oyakataTestNotificationSounds = (tested.oyakataTestNotificationSounds ?? 0) + 1
      } else shell.beep()
    },
    changed: attentionChanged,
    language: () => ui.language,
  })
  startUsage(app.getPath('userData'), (list) => send('usage:changed', list))
  watchClaudeNames((names) => send('claude:names', names))
  watchCodexNames((names) => send('codex:names', names))
  cleanAttachments(app.getPath('userData'))
  void draftAttachments.prune().catch(() => {})
  initMobile({
    userData: app.getPath('userData'),
    pageDir: join(__dirname, '../renderer'),
    onDevices: () => {
      relayPhonesChanged()
      send('mobile:devices-changed')
    },
    snapshot: phoneSnapshot,
    hooks: {
      watchChat: (key, sessionId, from, fromEnd, sendEntries) => {
        const s = phoneChatOf(sessionId)
        return !!s && watchChat(key, s.vendor, s.vendorSessionId, sendEntries, from, () => sessionFolders.get(sessionId), undefined, fromEnd && 'light')
      },
      olderChat: async (sessionId, conversation, before) => {
        const s = phoneChatOf(sessionId)
        return s?.vendorSessionId === conversation ? await readOlderChat(s.vendor, conversation, before, true) : { entries: [], from: 0 }
      },
      chatDetail: async (sessionId, conversation, toolIds) => {
        const s = phoneChatOf(sessionId)
        return s?.vendorSessionId === conversation ? await readToolDetail(s.vendor, conversation, toolIds) : []
      },
      unwatchChat: (key) => unwatchChat(key),
      // A message to a session that is not running (ended, or not started since the app opened) starts it.
      act: (sessionId, act) => {
        const status = statuses.get(sessionId)?.status ?? 'not-started'
        return phoneAct(sessionId, act.kind === 'message' && (status === 'not-started' || status === 'exited') ? { ...act, start: true } : act)
      },
      itemSeen: (n, at) => seeKeptItem(n, at),
      itemDone: (n, at) => mobileItemDone(allItems(), n, at),
      markRead: (sessionId, since) => {
        if (!phoneMayMarkRead(phoneSnapshot().sessions, sessionId, since)) return false
        setUnread(sessionId, false)
        return true
      },
      agentMissing: async (vendor) => (await agentInstalled(vendor, vendorCommand(savedSettings(), vendor))) === false,
      // As a scheduled run starts: a window's page makes the session with the new-session defaults (see useScheduledStarts).
      startSession: async (start) => {
        const state = parseState(appState())
        const cwd = state ? mobileStartFolder(state, start) : null
        if (!cwd) return { ok: false, error: 'That agent or folder is not available.' }
        return startScheduledRun({ id: PHONE_START_TASK_ID, name: '', enabled: true, schedule: { kind: 'manual' }, vendor: start.vendor, cwd, prompt: start.prompt, createdAt: Date.now(), ...(start.worktree ? { worktree: true } : {}) })
      },
      pendingApprovals: () => pendingApprovals(),
      lastAnswer: async (sessionId) => {
        const session = sessionById(sessionId)
        return (session && (await lastAnswer(session, statuses.get(sessionId)?.status === 'needs-approval' ? undefined : turnEndedAt(sessionId)))) ?? ''
      },
      terminalScreen: async (id) => {
        if (!phoneTerminal(id)) return null
        const recent = await recentOutput(id)
        if (!recent) return null
        // Draw overprinted lines and hide session keys before sending any text, as terminal read does.
        const { lines, more } = await shownLines(recent, 120)
        return (more ? '…\n' : '') + lines.join('\n')
      },
      sendTerminalLine: (id, text) => {
        // The agent may have exited into a shell since the last screen. Never send its reply there.
        if (!phoneTerminal(id) || agentEndedHere(id)) return false
        // One write to the current terminal, with no chat queuing, start or Enter retry.
        return sendPhoneLine(id, text, ptys.get(id), writeFoundTerminal)
      },
      composerList: async (sessionId, kind) => {
        const session = sessionById(sessionId)
        if (!session) return []
        if (kind === 'files') return folderFiles(session.cwd)
        if (kind === 'quick-commands') {
          const folder = projectFolder(session)
          if (session.draft || session.archived || !folder) return []
          return quickCommandsFor(savedSettings(), folder, process.platform).map(([, { name, command }]) => ({ name, command }))
        }
        return [...streamCommands(sessionId), ...acpCommands(sessionId), ...discoveredCommands(session.vendor, session.cwd, session.account?.folder)]
      },
      changes: (sessionId, file) => {
        const session = sessionById(sessionId)
        return phoneChanges(session?.cwd, file, session?.worktree)
      },
      commit: async (sessionId, message, stamp) => {
        const session = sessionById(sessionId)
        return session && !session.archived && !session.draft ? phoneCommit(session.cwd, stamp, message) : { ok: false, why: 'none' }
      },
      readFolder: async (sessionId, path) => {
        const session = sessionById(sessionId)
        return session && !session.archived ? phoneFolder(session.cwd, path) : null
      },
      readFile: async (sessionId, path) => {
        const session = sessionById(sessionId)
        return session && !session.archived ? phoneFile(session.cwd, path) : { kind: 'none', why: 'missing' }
      },
      answerItem: async (n, answer, askedAt) => {
        const kept = answerKeptItem(n, answer, askedAt)
        if (!kept.ok) return kept
        const status = statuses.get(kept.sessionId)?.status ?? 'not-started'
        const there = !!sessionById(kept.sessionId)
        // Not running, it is started, and the answer sent once its agent is ready: what is told (here
        // and in the item's log) is whether it went then, not that it was taken to send.
        const starts = there && (status === 'not-started' || status === 'exited')
        if (starts) itemAnswerStarting(n)
        const act = { kind: 'message' as const, text: kept.message }
        const sent = there && (starts
          ? (await actInWindow(kept.sessionId, { ...act, start: true, untilSent: true }, ANSWER_START_MS).catch(() => false)) === true
          : await phoneAct(kept.sessionId, act).catch(() => false))
        itemAnswerSent(n, sent)
        return { ok: true, sent }
      },
      answerApproval: (id, answer) => {
        const asked = pendingApprovals().find((r) => r.id === id)
        const ok = answerApproval(id, answer)
        // Answered from the phone: the session's status takes it, as from the app's chat.
        if (ok && asked && !pendingApprovals().some((r) => r.sessionId === asked.sessionId)) ptys.get(asked.sessionId)?.approvalAnswered()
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
  // The phone's way in through a relay, where one is set up (see relay.ts): while the page is open.
  initRelay({
    userData: app.getPath('userData'),
    mobilePort: () => (mobileStatus().open ? mobileStatus().port : 0),
    isPaired: mobilePaired,
    onChange: () => send('relay:status', relayStatus()),
  })
  powerMonitor.on('resume', relayAfterSleep)
  if (savedSettings().mobile) {
    void startMobile(mobilePort()).then((status) => {
      if (status.open && savedSettings().mobileRelay === true) setRelay(true)
    })
  }
  // Read before any page asks for them; each page is told when they change.
  startBots(app.getPath('userData'), () => send('bots:changed'), () => {
    const workbenches = (appState() as { workbenches?: { color?: unknown }[] } | null)?.workbenches
    return (Array.isArray(workbenches) ? workbenches : []).flatMap((w) => (isWorkbenchColor(w?.color) ? [w.color] : []))
  })
  registerIpc(draftAttachments)
  startTelemetry(appState)
  // Each page is told when the items change.
  startItems(app.getPath('userData'), (sessionId) => workingNow.has(sessionId))
  onItemsChanged((items) => send('items:changed', items))
  // The questions asked before the app started are not told again.
  for (const { n, ask } of itemAsks(allItems())) pushedAsks.add(`${n} ${ask.at}`)
  for (const item of itemsDoneUnseen(allItems())) pushedAsks.add(doneKey(item))
  onItemsChanged(itemsChangedForPhones)
  onBotRemoved(cancelBotItems)
  // Bots wake by themselves for what comes in for them (see botWakes.ts).
  startBotWakes(app.getPath('userData'), {
    bots: listBots,
    status: (id) => statuses.get(id)?.status,
    session: (id) => {
      const s = (appState() as AppState | null)?.sessions.find((x) => x.id === id)
      return s ? { title: s.title, ...(s.archived ? { archived: true } : {}), ...(s.lastActiveAt !== undefined ? { lastActiveAt: s.lastActiveAt } : {}) } : undefined
    },
    context: contextOf,
    usage: (bot) => usageOf(bot.vendor),
    items: allItems,
    itemsGiven: keptItemsGiven,
    newSessionId: () => newId('s'),
    send: async (id, text) => (await actInWindow(id, { kind: 'mail', text }, PHONE_ACT_MS).catch(() => false)) === true,
    // A bot's agent (Claude Code or Codex) tells a person's prompts from the app's, so its turns can be the bot's
    // (see delegatedTurns.ts), its work conversation included before it is in the state.
    delegate: (id) => delegated.asked(id),
    start: async (bot, work, text) => {
      const r = await startBotWork({ botId: bot.id, ...work, text })
      return r.ok ? { ok: true, sent: r.sent === true } : r
    },
    inUse: (id) => mailOnItsWay(id) || !!(appState() as AppState | null)?.workbenches.some((w) => sessionsInLayout(w.layout).includes(id)),
    setWorkSession: setBotWorkSession,
    pause: pauseBot,
    stopLooking: stopBotLooking,
    look: lookAroundOnce,
    tidy: tidyMemoryOnce,
    changed: () => send('bots:changed'),
  })
  onBotRemoved(botWakesRemoved)
  restoreBotWatches(join(app.getPath('userData'), 'bot-watches.json'))
  onBotRemoved(botWatchesRemoved)
  // The pull requests bots asked to be woken for are looked at while there are any (see pullRequestWatches.ts).
  startPullRequestWatches(join(app.getPath('userData'), 'pull-request-watches.json'), (id) => listBots().some((b) => b.id === id),
    (botId, text) => tellBot(botId, { kind: 'pull-request', fromTitle: 'Pull request', text }))
  onBotRemoved(pullRequestWatchesRemoved)
  onBotRemoved(stopLookAround)
  onBotRemoved(stopMemoryTidy)
  onWorkStarted(itemsSessionStartedWork)
  // Each page is told when the tasks or their runs change.
  startScheduledTasks(app.getPath('userData'), startScheduledRun, (sessionId) => workingNow.has(sessionId), () => {
    send('scheduled:changed')
  }, (botId, taskName, prompt) => tellBot(botId, { kind: 'schedule', fromTitle: taskName, text: prompt }))
  // The windows open when the app last went, each where it was, showing its workbench. Opened at
  // login, it starts by its icon instead, its windows as if folded: they open when it is clicked.
  if (closesToTray && openedAtLogin(process.argv)) {
    console.log('Opened at login: by the icon, with no window until asked')
    keepWindowsAway(windowsToOpen())
  } else for (const k of windowsToOpen()) createWindow(k.workbenchId, { place: k })
  if (closesToTray) {
    void startTray({ title: baseWindowTitle, open: showWindow, quit: () => app.quit() }, hiddenWindow)
  }
  const saved = savedSettings()
  startUpdater((status) => send('update:status', status), saved.updateFolder, installsUpdatesOnQuit(saved), updateChannelOf(saved), updateModeOf(saved))
  startKeepAwake(keepAwakeMode(saved), (id) => ptys.has(id), (status) => send('awake:status', status))
  app.on('activate', () => showWindow())
  desktopStarted = true
  void drainClaudeResumeRequests()
})

registerQuitCleanup(isFirstInstance, draftAttachments)
