import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, protocol, session, shell, webContents } from 'electron'
// First of the app's own: every handler set up after it hears only the app's page.
import './ipcGuard'
import { APP_HOST, APP_SCHEME } from './ipcSender'
// It counts the window's calls to every handler set up after it.
import { startProfile } from './debugProfile'
import { registerIpc } from './ipc/appIpc'
import { lookForPageStorage } from './pageStorage'
import { startCarriedFiles, sweepCarriedFiles } from './carriedFiles'
import { startFilesBefore } from './filesBefore'
import { CHAT_IMAGE_SCHEME, pruneChatImages, serveChatImage, setChatImageFolder } from './chatImages'
import { MEDIA_SCHEME } from './mediaPreview'
import { keepOffOtherComputers } from './otherComputerFiles'
import { appendFileSync, existsSync, readdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { allowsSkippingPermissions, applyStatePatch, checksSpelling, createInitialState, resolvedLanguage, itemAsks, vendorCommand, diffState, hasChatView, paneHolding, resumePastConversation, savedState, sessionOfConversation, parseState, newId, usesCodexAppServer, type MailNotNow, type AppState, type WindowCliRequest, type Session, conversationIdFromHook, devDataFolderName, installsUpdatesOnQuit, isBrowserToolName, updateChannelOf, updateModeOf, compactsIdleClaude, isHere, isNetworkPath, keepAwakeMode, machineKey, placeText, isWorkbenchColor, sessionsInLayout, readSessionLink, sessionLinkInArgs, argsBesideLink } from '@oyakata/core'
import { noteSubagentRecord } from './subagentRecords'
import { logsFolder, startLog } from './appLog'
import { lastInput, watchMainThread } from './mainThreadWatch'
import { timeRequests } from '../shared/slowCalls'
import type { AgentEvent } from '../shared/api'
import { cleanAttachments } from './attachments'
import { DraftAttachments } from './draftAttachments'
import { actInWindow, INTO_TURN_ACT_MS, phoneAct, startBotWork, startScheduledRun } from './pageActs'
import { approvalPlace } from './approvalPlace'
import { forgetApprovalAgent, holdApproval, noteApprovalAgent, onApprovals, releaseSession, SETTLING_EVENTS } from './approvals'
import { holdSecret, secretFolderName, setupSecrets, sweepSecrets } from './secrets'
import { askForUse, browserCommand, requestTab, setupAgentBrowser, browserFolderName, sweepBrowserPictures } from './agentBrowser'
import { startMadeFolders } from './madeFolders'
import { startFarRepositories } from './farRepositories'
import { startFarWorktrees } from './farWorktrees'
import { startMachineIdentities } from './machineIdentity'
import { machineReplaced } from './machineReplaced'
import { onMachineKnown } from './machineReady'
import { startUsageElsewhere } from './usageElsewhere'
import { startMadeWorktrees, worktreeOf } from './worktrees'
import { askUnsentWords, runPlanned, runPlans, runStatus } from './finishedRuns'
import { conversationGone } from './conversationGone'
import { agentEndedHere, runsHere } from './sessionRuntime'
import { farSessionCurrent } from './machineIdentity'
import { startFarDownloads } from './farDownload'
import { machineSaidWho } from './machineReady'
import { sessionsLeftOn, waitedFor } from './waitedForMachine'
import { whenStarted } from './cliWhenStarted'
import { cliTokensDir, contextOf, forgetEndedCliTokens, givenOwnTools, hookSetup, hooksDir, onStatusLine, removeOldGrokHooks, removeQuietly, sessionHooksDir } from './sessionHooks'
import { HTML_SCHEME } from './htmlPreview'
import { findPastClaudeConversation } from './history'
import { checkedClaudeResumeId, claudeConversationInUse, claudeResumeArg } from './claudeResume'
import { folderLaunchArg, whatIsAt } from './folderLaunch'
import { stopWatchingCodexSession } from './codexSessions'
import { startHookServer } from '../host/hookServer'
import { startTelemetry } from './telemetry'
import { proxyFromEnv } from './proxyFromEnv'
import { setResolveProxy } from './netRoute'
import { startKeepAwake } from './keepAwake'
import { setSpellCheck } from './spellCheck'
import { delegated, endAsKept, personSpokeAt, noteCleared, noteStartedByAgent, notePersonSpoke, noteStatus, notifyMissedTasks, notifyTaskWaits, setUnread, startAttention } from './attention'
import { cardWaits } from './openCards'
import { farCliCommand, handleCli, installCli, installGuidePlugin } from './cli'
import { keepAgentPace } from './keepAgentPace'
import { inventoryCommand } from './cliInventory'
import { pullRequestListCommand } from './cliPullRequest'
import { conversationSearchCommand } from './cliSearch'
import { farSessionFolder } from './farSessionFolder'
import { askedOfMachine } from './farSessionParts'
import { farTaskParts } from './farTasks'
import { terminalReadCommand } from './terminalRead'
import { agentWaits, dropTaskPrompts, heldTaskPrompts, holdTaskPrompt, sendAppWord, taskPromptHeld, mailCompacting, mailNotTaken, mailOnItsWay, mailStatusChanged, botWatchesRemoved, restoreBotWatches, restoreHeldMail, sessionStarted, sessionsCommand, startSessionMail, mailCleared } from './sessionMail'
import { watchClaudeNames } from './claudeNames'
import { watchCodexNames } from './codexNames'
import { codexTurnEnded, startUsage, usageOf } from './usage'
import { chatNow, reusedLooser } from './scheduledChats'
import { setupScheduleHere } from './scheduleHere'
import { archiveBlock } from './sessionArchive'
import { botRunAtLimit, botRunFailed, endPullRequestWait, scheduledMachineReached, scheduledTaskExists, startScheduledTasks, taskPromptNotSent, tasksWaitingForPullRequest, wakeTaskForPullRequest } from './scheduledTasks'
import { allItems, cancelBotItems, itemsSessionStartedWork, keptItemsGiven, onItemsChanged, startItems } from './items'
import { listBots, onBotRemoved, pauseBot, setBotWorkSession, startBots, stopBotLooking } from './bots'
import { botTurnHook, botWakesRemoved, startBotWakes, tellBot } from './botWakes'
import { pullRequestWatchesRemoved, startPullRequestWatches } from './pullRequestWatching'
import { personStopped, startPersonStopped } from './personStopped'
import { startWorktreeSetups } from './worktreeSetups'
import { queuedFile, startQueuedMessages } from './queuedMessages'
import { taskWatcher } from './pullRequestWatches'
import { lookAroundOnce, stopLookAround } from './lookAround'
import { stopMemoryTidy, tidyMemoryOnce } from './memoryTidy'
import { mobileApproval, mobileChanged, mobilePush, unserveMobile } from './mobile'
import { bringWindowsIntoReach, keepWindowsAway, keepWindowsReachable, windowsToOpen } from './windowPlace'
import { OPENED_AT_LOGIN_ARG, openedAtLogin } from './openAtLogin'
import { startTray } from './tray'
import { backFromUpdateAlone } from './updateAloneHere'
import { pruneUpdateCache, updateCacheFolder } from './updateCache'
import { startUpdater } from './updater'
import { reconnecting, takenUpSoon } from './machineBack'
import { foundTerminalOutput, hostHookKeys, hostReads, prepareSessionHost, foundTerminal, onFoundStatus, setHostHookHandlers, stopSessionHostForUninstall, type HookHandlers } from './sessionHost'
import { takeLoginShellEnv } from './loginShellEnv'
import { isStreamSession, setBrowserAsk, setMayBypass, streamPermission, streamSend, streamStillAsks } from './claudeStreamSessions'
import { chatKind } from './sessionKind'
import {
  codexServerStartMail,
  codexServerSteer,
  codexServerTurnUnderWay,
  isCodexServerSession,
  codexClearable,
  codexOpenedNow,
} from './codexAppServerSessions'
import { startSnoozeClock } from './snoozeClock'
import { claudeSessions, codexSessions, leadWindow, movingSessions, exitedSessions, openWindows, ptys, send, sendStatePatch, sessionFolders, starting, statuses, unconfirmedCodex, isDevBuild, productName, baseWindowTitle, hiddenWindow, closesToTray, PHONE_ACT_MS, say, ui, waitingForTrust, mobilePort } from './mainContext'
import { appLookedAt, inFront, sessionLookedAt, turnInFront } from './viewers'
import { playChosenSound } from './notificationSound'
import { createWindow, showNotification, showSessionWhenUp, showWindow } from './windowManager'
import { hostRestarting } from './hostRestart'
import { stoppedWithHost } from './hostStopped'
import { goingAway, quitState, registerQuitCleanup } from './quit'
import { noteHookMoved, noteMoved, startQuiet } from './quietSessions'
import { folderForLink, LINK_PROBLEMS, openedLink } from './sessionLinks'
import {
  appState,
  attentionChanged,
  keepState,
  noteRanOn,
  noteGoOnTurn,
  noteWorking,
  onWorkStarted,
  savedSettings,
  sessionById,
  workingNow,
  sessionAccountFolder,
  stateNamingSessions,
  runsElsewhere,
} from './appState'
import { hostHome, localHome, setUpSessionHost } from './hostStart'
import { itemsChangedForPhones, noteItemsToldBefore, startPhone } from './phoneHost'
import { describeSubagent, noteSubagentStarted, stopEndedSubagents, watchedSubagents } from './subagentsSeen'

// Development and test hooks:
//   OYAKATA_USER_DATA    use a separate data folder (keeps tests away from your real state)
//   OYAKATA_SCREENSHOT   save a PNG of the window a few seconds after load, then quit
//   OYAKATA_SCREENSHOT_CLICK  before the screenshot, click the button with this exact label
//   OYAKATA_STATUS_SOURCE=activity  skip status hooks and estimate status from terminal activity
//   OYAKATA_KEEP_SESSIONS=1  quitting leaves the session host and its terminals running, to be found again
//   OYAKATA_HOST_SCRIPT=<file>  the session host started is this one, an earlier version's say, not this build's own
//   OYAKATA_HOST_AS_INSTALLED=1  go on with a session host of an earlier version as an installed app does (see hostRenewal.ts)
//   OYAKATA_HOST_RUNTIME=0   the session host runs on the app's own runtime, from its files (as on a system it makes no copy for)
//   OYAKATA_AGENT_PACE=usual  agents' programs run at the pace they have while Windows' battery saver is on (see agentPace.ts)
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
lookForPageStorage()
const draftAttachments = new DraftAttachments(app.getPath('userData'))
const launchArgs = argsBesideLink(process.argv)
const launchResume = claudeResumeArg(launchArgs.slice(process.defaultApp ? 2 : 1))
// A link opened outside the app: a New session page with its message. Read before a folder, which it is not.
const launchLink = sessionLinkInArgs(process.argv)
// A folder the program was started with (`Oyakata ~/work`): a New session page is opened for it.
const launchFolder = folderLaunchArg(launchArgs, process.cwd(), process.defaultApp === true)
const isFirstInstance = app.requestSingleInstanceLock(launchResume ? { claudeResume: launchResume.id ?? '' } : launchLink ? { link: launchLink } : launchFolder ? { folder: launchFolder } : {})
const uninstalling = process.platform === 'win32' && app.isPackaged && launchArgs.includes('--stop-session-host-for-uninstall')
// The person's shell's PATH (macOS and Linux: see loginShellEnv.ts), asked for at once, while
// Electron starts.
const loginShellEnv = isFirstInstance && !uninstalling ? takeLoginShellEnv() : Promise.resolve()
const LOGIN_SHELL_WAIT_MS = 3000
if (!isFirstInstance) {
  if (uninstalling) app.exit(1)
  else app.quit()
} else if (!uninstalling) {
  startLog(app.getVersion())
  timeRequests(ipcMain)
  watchMainThread(() => (app.isReady() ? lastInput(powerMonitor.getSystemIdleState(60), powerMonitor.getSystemIdleTime()) : ''))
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
// Developer tools open in a window of their own, which would be on the screen of the person at the
// computer: a test run opens none, and only keeps that they were asked for, for the checks to read.
if (hiddenWindow)
  app.on('web-contents-created', (_event, contents) => {
    let open = false
    contents.openDevTools = () => { open = true }
    contents.closeDevTools = () => { open = false }
    contents.toggleDevTools = () => { open = !open }
    contents.isDevToolsOpened = () => open
  })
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

// The app's page and previews use their own schemes, named before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: HTML_SCHEME, privileges: { standard: true, secure: true } },
  { scheme: CHAT_IMAGE_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } },
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
])


const resumeRequests: (string | null)[] = launchResume ? [launchResume.id] : []
const folderRequests: string[] = launchFolder ? [launchFolder] : []
const linkRequests: string[] = launchLink ? [launchLink] : []
// macOS hands over a link this way, also before the app is ready.
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (uninstalling || !isFirstInstance) return
  linkRequests.push(url)
  void drainLinkRequests()
})
// macOS hands over a folder this way (`open -a Oyakata ~/work`), also before the app is ready.
app.on('open-file', (event, path) => {
  event.preventDefault()
  if (uninstalling || !isFirstInstance) return
  folderRequests.push(path)
  void drainFolderRequests()
})
let desktopStarted = false
let resuming = false

function resumeProblem(en: string, ja: string): void | Promise<unknown> {
  const message = say(en, ja)
  console.warn(message)
  if (hiddenWindow) {
    const tests = globalThis as { oyakataTestResumeProblems?: string[] }
    tests.oyakataTestResumeProblems = [...(tests.oyakataTestResumeProblems ?? []), message]
    return
  }
  return dialog.showMessageBox({ type: 'info', message })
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

/** Opens the New session page for each folder asked for from outside, in the window in front. Nothing starts there by itself. */
async function drainFolderRequests(): Promise<void> {
  if (!desktopStarted) return
  for (let folder = folderRequests.shift(); folder !== undefined; folder = folderRequests.shift()) {
    const found = isAbsolute(folder) ? await whatIsAt(folder) : 'network'
    if (found === 'network') {
      resumeProblem('Only a folder on this computer can be opened this way. Choose others on the New session page.', 'この方法で開けるのは、このコンピューターのフォルダーだけです。ほかの場所は「新しいセッション」のページで選んでください。')
      continue
    }
    if (found !== 'folder') {
      resumeProblem(found === 'missing' ? `The folder is not there: ${folder}` : `This is not a folder: ${folder}`, found === 'missing' ? `フォルダーがありません：${folder}` : `フォルダーではありません：${folder}`)
      continue
    }
    showWindow()
    const w = openWindows().find((o) => o.win === leadWindow()) ?? openWindows()[0]
    if (w) showSessionWhenUp(w, `folder:${folder}`)
  }
}

/** Links opened faster than this are not all shown: the last of them is. */
let openingLink = false
let linkProblemShown = false

/** Shows the New session page with a link's message, in the window in front. Nothing starts there by itself. */
async function drainLinkRequests(): Promise<void> {
  if (!desktopStarted || openingLink) return
  openingLink = true
  try {
    while (linkRequests.length) {
      const read = readSessionLink(linkRequests.splice(0).at(-1))
      if (!read.ok) {
        // A page may open one after another: they do not stack up questions.
        if (linkProblemShown) continue
        linkProblemShown = true
        void Promise.resolve(resumeProblem(...LINK_PROBLEMS[read.reason])).finally(() => { linkProblemShown = false })
        continue
      }
      const state = parseState(appState(), { drafts: true })
      const folder = state ? await folderForLink(read.link, state.sessions, state.settings) : null
      showWindow()
      const w = openWindows().find((o) => o.win === leadWindow()) ?? openWindows()[0]
      if (w) showSessionWhenUp(w, `link:${JSON.stringify(openedLink(read.link, folder))}`)
    }
  } finally {
    openingLink = false
  }
}

app.on('second-instance', (_event, args, _cwd, data) => {
  // Opened at login while already running (signed out and in again quickly): it stays as it is.
  if (uninstalling || args.includes(OPENED_AT_LOGIN_ARG)) return
  if (data && typeof data === 'object' && 'claudeResume' in data) {
    resumeRequests.push(checkedClaudeResumeId(data.claudeResume))
    void drainClaudeResumeRequests()
  } else if (data && typeof data === 'object' && 'link' in data && typeof data.link === 'string') {
    linkRequests.push(data.link)
    void drainLinkRequests()
  } else if (data && typeof data === 'object' && 'folder' in data && typeof data.folder === 'string') {
    folderRequests.push(data.folder)
    void drainFolderRequests()
  } else showWindow()
})

app.whenReady().then(async () => {
  if (!isFirstInstance) return
  if (uninstalling) {
    // What Tailscale serves of the phone's page goes with the app (only what goes to its page). The
    // installer asks this only to uninstall, never to update or install over it (installer.nsh).
    const unserving = unserveMobile(mobilePort())
    const stopped = await stopSessionHostForUninstall(app.getPath('userData'), hostHome()).catch(() => false)
    await unserving
    app.exit(stopped ? 0 : 1)
    return
  }
  // Windows names notifications by this ID; the installer's shortcut carries the same one.
  if (process.platform === 'win32') app.setAppUserModelId(isDevBuild ? 'io.github.harady.oyakata.dev' : 'io.github.harady.oyakata')
  // A shell slow to start does not hold the window long; what starts after it is read uses its PATH.
  await Promise.race([loginShellEnv, new Promise((r) => setTimeout(r, LOGIN_SHELL_WAIT_MS))])
  setChatImageFolder(join(app.getPath('userData'), 'chat-images'))
  startFilesBefore(localHome('files-before'))
  startCarriedFiles(join(app.getPath('userData'), 'carried'))
  startMadeWorktrees(join(app.getPath('userData'), 'worktrees-made.json'))
  startFarWorktrees(join(app.getPath('userData'), 'worktrees-made-elsewhere.json'))
  startFarRepositories(join(app.getPath('userData'), 'repositories-agreed.json'))
  startUsageElsewhere(join(app.getPath('userData'), 'usage-elsewhere.json'))
  startMachineIdentities(join(app.getPath('userData'), 'machines-known.json'), machineReplaced, sessionsLeftOn)
  startMadeFolders(join(app.getPath('userData'), 'folders-made.json'))
  startFarDownloads(join(app.getPath('userData'), 'downloads-unfinished.json'))
  protocol.registerSource(APP_SCHEME, {
    routes: [{ match: { host: APP_HOST }, source: { type: 'directory', root: join(__dirname, '../renderer'), index: '' } }],
  })
  protocol.handle(CHAT_IMAGE_SCHEME, (request) => serveChatImage(request.url, request.headers.get('origin')))
  // Before any window: what a reply shows never reaches another computer's files. It is the
  // session's one request listener: no other may be set for it (it would replace this one).
  keepOffOtherComputers(session.defaultSession, app.getAppPath())
  // The relay and phone notifications go the way Electron would (see netRoute.ts).
  setResolveProxy((url) => session.defaultSession.resolveProxy(url))
  // Old images are removed once the app has settled, out of the way of its start.
  setTimeout(() => pruneChatImages(), 60_000).unref()
  // The installer of the version now running is no use any more (see updateCache.ts); only an installed app has one.
  if (app.isPackaged && process.env.OYAKATA_HIDDEN !== '1') setTimeout(() => { try { pruneUpdateCache(updateCacheFolder(), app.getVersion()) } catch { /* Left for the next start. */ } }, 60_000).unref()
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
  // A request of the `oyakata` command handed to the window (see handleCli).
  const askCliWindow = (id: string, sessionId: string, request: WindowCliRequest): boolean => {
    const target = request.kind === 'file-list' ? windowHoldingSession(parseState(appState()), sessionId)
      : request.kind === 'archive-started' ? windowHoldingSession(parseState(appState()), request.target)
      : request.kind === 'open-change' ? openWindows().find((w) => w.shown.has(sessionId)) : undefined
    const window = target?.win ?? leadWindow()
    if (!window) return false
    window.webContents.send('cli:request', id, sessionId, request)
    return true
  }
  // What comes to the endpoint for the agents' hooks, the session host's or the app's own.
  /** How many of each session's next PermissionRequest events are about the browser tools. */
  const browserToolHooks = new Map<string, number>()
  const hookHandlers: HookHandlers = {
    event: (event: AgentEvent, machine?: string) => {
      // Codex: once a hook names the conversation, the session-file search is not needed.
      if (conversationIdFromHook(event)) stopWatchingCodexSession(event.sessionId)
      // The session moved on, so a prompt still open in the chat was answered in the terminal.
      if (event.sessionId && SETTLING_EVENTS.has(event.name)) releaseSession(event.sessionId, { hooksOnly: true })
      if (event.name === 'Stop' && !machine && codexSessions.has(event.sessionId)) codexTurnEnded(sessionAccountFolder(event.sessionId))
      send('agent:event', event)
      if (event.sessionId) noteHookMoved(event.sessionId, event.name)
      // Forgotten as a turn begins: one cut short does not end with a Stop that says it anew.
      if (event.sessionId && !event.agentId && (event.name === 'Stop' || event.name === 'UserPromptSubmit')) runPlanned(event.sessionId, event.planned)
      // A chat's turns are told by its stream (see sessionRuntime.ts).
      if (event.sessionId && !event.agentId && !isStreamSession(event.sessionId) && !isCodexServerSession(event.sessionId)) botTurnHook(event.sessionId, event)
      if (event.name === 'PreCompact' && event.sessionId && !event.agentId) mailCompacting(event.sessionId)
      const browserAsks = event.name === 'PermissionRequest' ? (browserToolHooks.get(event.sessionId) ?? 0) : 0
      if (browserAsks) browserToolHooks.set(event.sessionId, browserAsks - 1)
      // What a chat asks, its stream says too, and what it was doing before (see claudeStreamSessions.ts).
      else if (event.sessionId && !(event.notificationType === 'elicitation_dialog' && isStreamSession(event.sessionId))) ptys.get(event.sessionId)?.statusHook(event)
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
      // A /clear typed for another session's message is done (see mailCleared). After the page has
      // heard of it, so that what is recorded of who cleared it stays.
      if (event.sessionId && !event.agentId && event.name === 'SessionEnd' && event.reason === 'clear') mailCleared(event.sessionId)
      // The record named is on the machine the session runs on.
      if (event.name === 'SubagentStart' && event.sessionId && event.agentId && event.transcriptPath && !machine && !runsElsewhere(event.sessionId)) {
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
      // A chat's question about a browser tool may be answered by a site that is allowed already: whether
      // the person is asked, its stream says (see claudeStreamSessions.ts). The event follows this at once.
      if (isStreamSession(sessionId) && isBrowserToolName((body as { tool_name?: unknown } | null)?.tool_name)) {
        browserToolHooks.set(sessionId, (browserToolHooks.get(sessionId) ?? 0) + 1)
        return false
      }
      return claudeSessions.has(sessionId) && holdApproval(sessionId, body, reply, gone, { viaStream: isStreamSession(sessionId) })
    },
    statusLine: onStatusLine,
    // Once the start of its session is through (whenStarted): its agent can ask as soon as it runs.
    cli: (payload, caller, machine) =>
      whenStarted(runsHere(caller) ? undefined : starting.get(caller)).then(() => machine
        ? machineSaidWho(machine).then((said) => farCliCommand(payload, caller, machine, { runsHere, ask: askCliWindow, agentEnded: agentEndedHere, sessions: sessionsCommand, state: () => parseState(appState()) ?? null, current: (id, name) => said && farSessionCurrent(id, name) }))
        : handleCli(
            payload,
            caller,
            runsHere,
            askCliWindow,
            agentEndedHere,
            (id) => sessionFolders.get(id) ?? (foundTerminal(id) ? sessionById(id)?.cwd : undefined),
            sessionsCommand,
            sessionStarted,
            (seconds) => startProfile(seconds, logsFolder(), () => BrowserWindow.getAllWindows().map((w) => w.webContents)),
            (request, home, from) => inventoryCommand(request, parseState(appState()), home, from, runningSession),
            holdSecret,
            browserCommand,
            (request) => terminalReadCommand(request, parseState(appState()), runningSession, recentOutput, hostReads),
            (json) => pullRequestListCommand(parseState(appState()), (id) => (runsHere(id) ? (statuses.get(id)?.status ?? 'running') : undefined), json),
            (id, request, home) => conversationSearchCommand(parseState(appState()), id, request, home),
            (place, vendor) => farSessionFolder(place, vendor, parseState(appState()), askedOfMachine),
          )),
  }
  const codexNotTakenUp = (id: string): boolean => {
    const session = ptys.has(id) || !runsHere(id) ? null : sessionById(id)
    return !!session && usesCodexAppServer(session)
  }
  askUnsentWords(async (id) => {
    let why: MailNotNow | undefined
    const none = await actInWindow(id, { kind: 'mail', text: '', unsent: true }, PHONE_ACT_MS, (w) => (why = w))
    return none === true ? 'none' : why === 'draft' ? 'words' : 'unknown'
  })
  startSessionMail(
    {
      state: () => (appState() as AppState | null) ?? null,
      // A terminal whose status is not told yet counts as idle: the window looks at its screen before
      // typing. One the session host left running, not taken up yet, runs as well: the window takes
      // it up to type in it.
      // A Codex chat its move has stopped does not run till that is over, whatever its process says.
      status: (id) => (runsHere(id) && !unconfirmedCodex.has(id) ? (statuses.get(id)?.status ?? 'running') : undefined),
      turnEnd: (id) => statuses.get(id)?.end,
      agentEnded: agentEndedHere,
      exited: (id) => exitedSessions.has(id),
      meantFor: waitedFor,
      type: (id, text, scheduled) => actInWindow(id, { kind: 'mail', text, ...(scheduled ? { scheduled: true as const } : {}) }, PHONE_ACT_MS, (why) => mailNotTaken(id, why)),
      taskPromptsChanged: () => send('scheduled:waiting-changed'),
      taskPromptWaits: notifyTaskWaits,
      taskPromptLost: taskPromptNotSent,
      startCodex: async (id, text, beforeSend, later) => {
        const ready = await actInWindow(id, { kind: 'mail', text: '', checkOnly: true }, PHONE_ACT_MS, (why) => mailNotTaken(id, why))
        if (ready !== true || movingSessions.has(id) || unconfirmedCodex.has(id)) return 'refused'
        mailNotTaken(id, 'codex-not-ready')
        return codexServerStartMail(id, text, beforeSend, later)
      },
      command: (id, text) => phoneAct(id, { kind: 'command', text }),
      clearable: (id) => phoneAct(id, { kind: 'mail', text: '', checkOnly: true, clearing: true }),
      plansLater: runPlans,
      askedPerson: (id) => itemAsks(allItems()).some((item) => item.ask.by === id),
      personAt: personSpokeAt,
      personCleared: noteCleared,
      codexClearable,
      codexOpenedNow,
      newConversation: (id) => phoneAct(id, { kind: 'new-conversation' }),
      startedByAgent: noteStartedByAgent,
      personTyped: notePersonSpoke,
      nothingSaid: (s) => (isHere(s.cwd) ? conversationGone(s.vendor, s.vendorSessionId, vendorCommand(savedSettings(), s.vendor)) : Promise.resolve(false)),
      cleared: (id, by, previous) => void phoneAct(id, { kind: 'cleared', by, previous }),
      context: contextOf,
      compactsIdle: () => compactsIdleClaude(savedSettings()),
      subagentsRunning: (id) => (watchedSubagents.get(id)?.running.size ?? 0) > 0,
      archiveBlock,
      delegated: (id) => delegated.asked(id),
      // A Codex chat takes a message into the turn under way, as its chat's send does: no window
      // needed. So does Claude Code, as it does one a person sends while it works: written to its
      // stream as a chat, typed into its input box (by the window) in a terminal.
      // Of a Codex chat no window has taken up since the app opened, only that it works is known (see steer).
      midTurn: (id) => codexServerTurnUnderWay(id) || sessionById(id)?.vendor === 'claude' || codexNotTakenUp(id),
      steer: (id, text, later) => {
        if (isCodexServerSession(id)) return codexServerSteer(id, text, later)
        if (isStreamSession(id)) return Promise.resolve(streamSend(id, text, []) ? 'taken' : 'refused')
        // Taken up by a window for this; its turn is known a moment after, and the message given then.
        if (codexNotTakenUp(id)) return actInWindow(id, { kind: 'mail', text: '', checkOnly: true }, PHONE_ACT_MS).then(() => (ptys.has(id) ? 'later' : 'refused'))
        // Taken once the window has seen it sent from the input box. Its input box not free just now
        // (someone's words in it, a screen of its own over it): tried again a while later, as it
        // works on. Its turn over, or its agent gone before Enter: as usual. Typed in, never seen
        // sent: never given again.
        let why: MailNotNow | undefined
        // Running on in the session host, taken up by no window yet (not shown since the app opened):
        // the window takes it up for this, and only then is it known how it takes a message. Not
        // refused by it, so given again; one that cannot be taken up waits for its turn to end.
        const takenUp = ptys.has(id)
        return actInWindow(id, { kind: 'mail', text, midTurn: true }, INTO_TURN_ACT_MS, (w) => (why = w)).then((ok) =>
          ok === true ? 'taken' : ok === 'unsure' ? 'left' : (why && why !== 'not-at-rest') || (!takenUp && ptys.has(id)) ? 'later' : 'refused',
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
  onFoundStatus((id, status, stopped) => {
    // Of another machine, cut off: it has not ended while it is reconnected, and is taken up when it is back.
    if (ptys.has(id) || takenUpSoon(id) || (status.status === 'exited' && reconnecting(id))) return
    const before = statuses.get(id)?.status ?? 'not-started'
    const end = endAsKept(id, status.status, status.end, status.turnFailed)
    if (end !== status.end) status = { ...status, end }
    statuses.set(id, status)
    runStatus(id, status.status)
    if (status.status === 'exited' && !runsHere(id)) exitedSessions.add(id)
    send('agent:status', id, status.status, status.source, false, status.end, status.resetsAt)
    // Only more is known of the turn that ended: it is not over once more.
    if (before === status.status && status.end) return mobileChanged()
    noteWorking(id, status.status)
    noteRanOn(id)
    noteStatus(id, before, status.status, undefined, status.end, stopped)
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
  keepAgentPace(app.getPath('userData'))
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
      if (!now || cardWaits(sessionId)) return
      noteMoved(sessionId)
      send('agent:status', sessionId, now.status, now.source, false, now.end, now.resetsAt)
      noteStatus(sessionId, 'needs-approval', now.status)
    },
  })
  setupScheduleHere({
    asked: () => send('schedule-here:changed'),
    // The person's turn while the command waits, as with a secret.
    waits: (sessionId, waits) => {
      const now = statuses.get(sessionId)
      if (waits) {
        send('agent:status', sessionId, 'needs-approval', 'hooks')
        noteStatus(sessionId, now?.status ?? 'working', 'needs-approval')
      } else if (now && !cardWaits(sessionId)) {
        noteMoved(sessionId)
        send('agent:status', sessionId, now.status, now.source, false, now.end, now.resetsAt)
        noteStatus(sessionId, 'needs-approval', now.status)
      }
    },
    cleared: () => send('schedule-here:changed'),
  })
  setupAgentBrowser({
    folder: () => join(app.getPath('userData'), 'agent-browser'),
    openTab: (sessionId, url) => {
      const window = (openWindows().find((w) => w.shown.has(sessionId))?.win ?? leadWindow())?.webContents
      return window ? requestTab(window, sessionId, url) : Promise.resolve(null)
    },
    fullAccess: (sessionId) => streamPermission(sessionId) === 'bypassPermissions',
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
        if (!now || cardWaits(sessionId)) return
        noteMoved(sessionId)
        send('agent:status', sessionId, now.status, now.source, false, now.end, now.resetsAt)
        noteStatus(sessionId, 'needs-approval', now.status)
      },
    },
  })
  setBrowserAsk(askForUse, givenOwnTools)
  setMayBypass(() => allowsSkippingPermissions(savedSettings()))
  onApprovals({
    request: (request) => {
      send('approval:request', request)
      mobileApproval({ kind: 'approval', request })
    },
    cleared: (id, sessionId) => {
      send('approval:cleared', id, sessionId)
      mobileApproval({ kind: 'approval-cleared', id, sessionId })
    },
    place: async (sessionId, file) => {
      const folder = sessionById(sessionId)?.cwd
      return folder ? approvalPlace(folder, file) : null
    },
    folder: (sessionId) => sessionById(sessionId)?.cwd,
  })
  setUpSessionHost()
  // A notice about mail can be written before the first window tells us its language.
  ui.language = resolvedLanguage((appState() as AppState | null)?.settings, process.env.OYAKATA_LANGUAGE || app.getLocale())
  const hostFound = prepareSessionHost()
  // What was held for sessions when the app last went goes to them once the app knows which the
  // host runs still (or that it could not find out): till then nothing held is typed in or written.
  void hostFound.then(restoreHeldMail, () => restoreHeldMail())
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
      const state = stateNamingSessions()
      if (!state) return
      const known = new Set(state.sessions.map((s) => secretFolderName(s.id)))
      sweepSecrets((name) => known.has(name))
    }
    sweepSecretFiles()
    const named = stateNamingSessions()
    if (named) void sweepCarriedFiles(named.sessions)
    setInterval(sweepSecretFiles, 60 * 60_000).unref()
    // No session host to run the hooks' endpoint: the app runs its own.
    if (hostHookKeys()) return
    try {
      hookSetup.ownHookServer = await startHookServer(hookHandlers.event, hookHandlers.permission, hookHandlers.statusLine, hookHandlers.cli, cliTokensDir())
    } catch (err) {
      // Sessions still run; they just report no status beyond running and exited.
      console.error('Could not start the status hook server:', err)
    }
    // What runs still is not known: nothing is cleared, and no session starts (see findHost).
  }, () => {})
  startAttention({
    continued: (id) => noteGoOnTurn(id, true),
    looking: sessionLookedAt,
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
    leaving: (id) => goingAway() || hostRestarting() || (id !== undefined && stoppedWithHost(id)),
    inApp: appLookedAt,
  })
  startSnoozeClock()
  startUsage(app.getPath('userData'), (list) => send('usage:changed', list))
  watchClaudeNames((names) => send('claude:names', names))
  watchCodexNames((names) => send('codex:names', names))
  // Read before old copies of attached files go: those of a message still queued stay.
  startQueuedMessages(join(app.getPath('userData'), 'queued-messages.json'), (id) => !webContents.fromId(id) || webContents.fromId(id)!.isCrashed(), (page, sessionId) => {
    // Not known yet (its page has not had the state): taken to show it still, as before it loaded again.
    const workbench = openWindows().find((w) => w.pageId === page)?.workbenchId
    const shown = workbench ? (appState() as AppState | null)?.workbenches.find((w) => w.id === workbench) : undefined
    return !shown || sessionsInLayout(shown.layout).includes(sessionId)
  })
  cleanAttachments(app.getPath('userData'), queuedFile)
  void draftAttachments.prune(queuedFile).catch(() => {})
  startPhone({ phoneTerminal, recentOutput })
  // One whose machine cannot be reached, or that nothing has taken up, is not heard.
  startQuiet(() => [...statuses].flatMap(([id, s]) => (s.status === 'working' && ptys.has(id) && !reconnecting(id) ? [id] : [])), (quiet) => {
    send('agent:quiet', [...quiet])
    mobileChanged()
  })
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
  noteItemsToldBefore()
  onItemsChanged(itemsChangedForPhones)
  onBotRemoved(cancelBotItems)
  // Bots wake by themselves for what comes in for them (see botWakes.ts).
  startBotWakes(app.getPath('userData'), {
    bots: listBots,
    online: () => net.isOnline(),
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
    runFailed: botRunFailed,
    runAtLimit: botRunAtLimit,
    stopLooking: stopBotLooking,
    look: lookAroundOnce,
    tidy: tidyMemoryOnce,
    changed: () => send('bots:changed'),
  })
  onBotRemoved(botWakesRemoved)
  restoreBotWatches(join(app.getPath('userData'), 'bot-watches.json'))
  const stateNaming = stateNamingSessions()?.sessions
  const sessionsNamed = stateNaming ? new Set(stateNaming.map((s) => s.id)) : null
  startWorktreeSetups(join(app.getPath('userData'), 'worktree-setups.json'), (id) => !webContents.fromId(id) || webContents.fromId(id)!.isCrashed(), sessionsNamed)
  onBotRemoved(botWatchesRemoved)
  startPersonStopped(join(app.getPath('userData'), 'stopped-sessions.json'), sessionsNamed)
  onBotRemoved(pullRequestWatchesRemoved)
  onBotRemoved(stopLookAround)
  onBotRemoved(stopMemoryTidy)
  onWorkStarted(itemsSessionStartedWork)
  // A run whose agent ended in the middle of its turn is still in workingNow, but at work no longer. Where only its
  // machine was lost, the task's next run reaches that first, which takes up what still works there.
  const runAtWork = (id: string): boolean => workingNow.has(id) && (!exitedSessions.has(id) || reconnecting(id))
  // Each page is told when the tasks or their runs change.
  startScheduledTasks(app.getPath('userData'), async (task, replacedSeen) => {
    // Going on in a session that runs: what is typed there and not sent is the person's, so the prompt waits for it.
    const running = task.continueSessionId
    if (!running || (isHere(task.cwd) && !existsSync(task.cwd)) || !holdTaskPrompt(task, running)) return startScheduledRun(task, { replacedSeen })
    setUnread(running, true, true)
    return { ok: true, sessionId: running }
  }, runAtWork, () => {
    send('scheduled:changed')
  }, (botId, taskName, prompt, run) => tellBot(botId, { kind: 'schedule', fromTitle: taskName, text: prompt, run }),
  (taskId) => pullRequestWatchesRemoved(taskWatcher(taskId)), (sessionId) => waitingForTrust.has(sessionId) || taskPromptHeld(sessionId), notifyMissedTasks, dropTaskPrompts,
  { now: chatNow, folder: (chat) => sessionById(chat.sessionId)?.cwd, held: (taskId) => heldTaskPrompts().some((p) => p.taskId === taskId), looser: reusedLooser },
  farTaskParts)
  // The pull requests bots asked to be woken for are looked at while there are any (see pullRequestWatches.ts).
  // After the tasks: the watch of a task not loaded yet would be dropped.
  startPullRequestWatches(join(app.getPath('userData'), 'pull-request-watches.json'), (id) => listBots().some((b) => b.id === id),
    (botId, text) => tellBot(botId, { kind: 'pull-request', fromTitle: 'Pull request', text }),
    { exists: scheduledTaskExists, waiting: tasksWaitingForPullRequest, wake: wakeTaskForPullRequest, ended: endPullRequestWait },
    {
      alive: (id) => { const state = appState() as AppState | null; return state ? state.sessions.some((s) => s.id === id && !s.archived && !s.draft) : undefined },
      waits: agentWaits,
      send: sendAppWord,
      changed: () => send('auto-fix:changed'),
      asks: () => send('auto-fix:asks'),
      personStopped,
    }, () => net.isOnline())
  onMachineKnown((machine) => scheduledMachineReached(machineKey(placeText(machine, '/'))!))
  setSpellCheck(checksSpelling(savedSettings()))
  // The windows open when the app last went, each where it was, showing its workbench. Opened at
  // login, or back from an update it took with no window open, it starts by its icon instead, its
  // windows as if folded: they open when it is clicked.
  const back = backFromUpdateAlone(launchArgs)
  if (closesToTray && (back || openedAtLogin(launchArgs))) {
    console.log(`${back ? 'Back from an update' : 'Opened at login'}: by the icon, with no window until asked`)
    keepWindowsAway(windowsToOpen())
  } else for (const k of windowsToOpen()) createWindow(k.workbenchId, { place: k })
  // A test run's windows sit far off screen on purpose: it only offers a way to try this.
  if (hiddenWindow) (globalThis as { oyakataBringWindowsIntoReach?: typeof bringWindowsIntoReach }).oyakataBringWindowsIntoReach = bringWindowsIntoReach
  else keepWindowsReachable()
  if (closesToTray) {
    void startTray({ title: baseWindowTitle, open: showWindow, quit: () => app.quit() }, hiddenWindow)
  }
  const saved = savedSettings()
  startUpdater((status) => send('update:status', status), saved.updateFolder, installsUpdatesOnQuit(saved), updateChannelOf(saved), updateModeOf(saved))
  startKeepAwake(keepAwakeMode(saved), (id) => ptys.has(id), (status) => send('awake:status', status))
  app.on('activate', () => showWindow())
  desktopStarted = true
  void drainClaudeResumeRequests()
  void drainFolderRequests()
  void drainLinkRequests()
})

registerQuitCleanup(isFirstInstance, draftAttachments)
