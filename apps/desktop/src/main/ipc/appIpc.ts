// The rest of what the pages ask the main process for, registered as the app gets ready: the state,
// windows and workbenches, sessions and their terminals, the oyakata command, phones and more.
import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, type SaveDialogOptions, shell } from 'electron'
import { existsSync, readFileSync, type Stats } from 'node:fs'
import { copyFile, stat } from 'node:fs/promises'
import { homedir, totalmem } from 'node:os'
import { basename, join } from 'node:path'
import { AGENT_REMOVED, continuesAfterRestart, notePlaceOfTrusted, isRemovedAgent, isValidVendorSessionId, acpForksChat, ACCOUNTS_MAX, allVendors, applyStatePatch, type ApprovalAnswer, type AppSettings, type AppState, CLAUDE_FILE_CHECKPOINTS_ENV, claudeRewindFilesArgs, cleanCommand, FOLDER_NOT_TRUSTED, isMailNotNow, SCRATCH_FOLDER, SCRATCH_PARENT, isStatePatch, keepAwakeMode, type McpAddRequest, type McpScope, parseSettings, parseSessionLimit, parsePlace, parseState, vendorCommand, vendorEnv, rememberModel, type StatePatch, type VendorId, validShortcutKeyChoices } from '@oyakata/core'
import type { AgentEvent, AppInfo, CodexMcpChange, SpawnReply, SpawnRequest } from '../../shared/api'
import { execFileHidden } from '../../shared/hiddenChild'
import { answerApproval, pendingApprovals, releaseSession } from '../approvals'
import { answerSecret, pendingSecrets } from '../secrets'
import { answerBrowserAccess, pendingBrowserAccess } from '../agentBrowser'
import { folderTrusted, placeToKeep, previewTrusted, setPlaceKeeper, terminalAsksAbout, TRUST_FIRST } from '../folderTrust'
import { makeFolder } from '../madeFolders'
import { editingFile } from '../editedFiles'
import { appState, cutOffNow, keepState, newPagesFromBefore, noteGoOnTurn, savedSettings, sessionById, stateNamingSessions, statePath, waitsToGoOn } from '../appState'
import { lastAnswer } from '../sessionRead'
import { quietNow } from '../quietSessions'
import { saveAttachment } from '../attachments'
import { clearUnread, notePrompt, noteStatus, replyRead, replyShown, setUnread, turnEndedAt } from '../attention'
import { chatImageFile, chatImagePath, grokImageNamed } from '../chatImages'
import { codexInfoOf, conversationFile } from '../chatWatch'
import { codexServerPermissions, codexSkills } from '../codexAppServerSessions'
import { claudeAiTitle } from '../claudeAiTitle'
import { currentClaudeNames } from '../claudeNames'
import { rewindFilesThere } from '../claudeRewind'
import { cliAnswered } from '../cli'
import { registerWorkLocationIpc } from '../workLocation'
import { currentCodexNames } from '../codexNames'
import { discoveredCommands } from '../composerSources'
import { findFileContentsIn, folderFiles } from '../folderSearch'
import { farAll, farFindContents, farImage, farNamed, isFar } from '../farFiles'
import { showsElsewhere } from '../farPages'
import { missingFarFolders } from '../farWorktrees'
import { imagePreview } from '../imagePreview'
import { localImage } from '../readFiles'
import { acpCommandNames, acpCommands } from '../acpSessions'
import { streamCommands, streamStillAsks } from '../claudeStreamSessions'
import type { DraftAttachments } from '../draftAttachments'
import { editorById, editorPosition, editorUrl, installedEditors } from '../editors'
import { openFolderThere } from '../openFolderThere'
import { copyFileToClipboard } from '../fileClipboard'
import { chatEditorPath, localFileRunsWhenOpened, registerFileIpc, sessionPdfUrl } from '../files'
import { bringFilesBack, claudeTrackedFiles, dropFilesBefore, filesBeforeOf, keepFilesBefore, settleFilesBefore } from '../filesBefore'
import { firstRunSeen, isFirstRun } from '../firstRun'
import { firstSessionAgent } from '../agentPresence'
import { freeMemory } from '../freeMemory'
import { readSystemRoom, startTurn } from '../goOnTurns'
import { turnToGoOn } from '../waitedForMachine'
import { watchGrokConversation } from '../grokWatch'
import { restartHostFromApp } from '../hostRestart'
import { registerHtmlPreview } from '../htmlPreview'
import { registerMediaPreview } from '../mediaPreview'
import { keepAwakeStatus, setKeepAwakeMode } from '../keepAwake'
import { openAtLogin, setOpenAtLogin } from '../openAtLogin'
import { agentInfoSaid, type AppWindow, appWindows, closesToTray, ending, exitedSessions, hiddenWindow, isDevBuild, mobilePort, movingSessions, openWindows, phoneActs, phoneUnsentAt, ptys, send, sendStatePatch, starting, statuses, statusSources, stops, terminalWindows, ui, unconfirmedCodex, windowOf, waitingForTrust } from '../mainContext'
import { mobileChanged } from '../mobile'
import { otherChangesIn } from '../otherChanges'
import { limitSaid } from '../sessionLimits'
import { keepQueued, parseQueuedMessages, takeQueuedWithFiles } from '../queuedMessages'
import { appOfLink, openAppLink, openLocalPath, openUrl, revealPath } from '../outsideApp'
import { scheduledDone, scheduledQueue } from '../pageActs'
import { registerPageStorage } from '../pageStorage'
import { isTestRun } from '../hiddenRun'
import { isFullPath, isLocalPath, previewProjectRoot, sessionPath } from '../pathChecks'
import { imagePeek } from '../imagePeek'
import { pipeCommand } from '../pipeCommand'
import { projectPreviews } from '../projectPreviews'
import { codexMcpChange, codexMcpList } from '../codexMcp'
import { mcpAdd, mcpList, mcpLogin, mcpLogout, mcpRemove, mcpSwitch } from '../mcpManage'
import { projectTools } from '../projectTools'
import { createInstructionFile, instructionFiles } from '../instructionFiles'
import { finishFileSaves, HOST_END_WAIT_MS, hostState, quitAfterFileSaves, quitState, restartOnceEnded } from '../quit'
import { lookNow as lookAtScheduledTasks } from '../scheduledTasks'
import { claudeMessageName, grokRecordSaid, userEnv } from '../sessionHooks'
import { readProcessUsage } from '../processUsage'
import { networkIsBack, reconnectingNow, reconnectNow, stopReconnecting } from '../machineBack'
import { adoptable, foundTerminalPids, hostIsSlow, keepOnlySessions, leaveMachineHosts, onHostSlow } from '../sessionHost'
import { endThemAgain, notStopped, onNotStopped } from '../notStopped'
import { keepTerminalHistoryOf, takeTerminalHistory } from '../terminalHistory'
import { mailNotStartedAgain } from '../sessionMail'
import { agentEndedHere, createSessionRuntime, endSession, killSession, sleepHiddenWorktree, STARTED_AGAIN, stopSession } from '../sessionRuntime'
import { findGitBash, hasWindowsWslShell } from '../shellLaunch'
import { countAgentStart } from '../telemetry'
import { setTrayWords } from '../tray'
import { builtInUpdateFolder } from '../updater'
import { readUsage } from '../usage'
import { startUsageReading, stopUsageReading, usageBreakdownNow } from '../usageBreakdown'
import { addViewer, chatsShownChanged, inFront, readWorkbench, setTurnShown, ownerOf } from '../viewers'
import { badge, copyToClipboard, foldLater, foldState, openWantedWindows, openWorkbenchWindow, pagesUp, pointerOutside, runMenuAction, setMenuBar, settingsOnLoad, settleWindows, shownElsewhere, showNotification, showOnLoad, showWindow, showWorkbenchIn, stateFor, tellTabDragged, trayWords } from '../windowManager'
import { playChosenSound, playSound } from '../notificationSound'
import { notificationHealth, onRequestMissed, openNotificationSettings, requestMissed, sendTestNotification } from '../notificationDelivery'
import { madeFrom, missingFolders, sameFolder } from '../worktrees'
import { accountFolder, registerAgentCheckIpc } from './agentCheckIpc'
import { registerBrowserIpc } from './browserIpc'
import { registerChangesIpc } from './changesIpc'
import { registerChatIpc } from './chatIpc'
import { hasDraftSession, registerDraftAttachmentsIpc } from './draftAttachmentsIpc'
import { registerHistoryIpc } from './historyIpc'
import { registerMobileIpc } from './mobileIpc'
import { registerPtyIpc } from './ptyIpc'
import { registerPullRequestsIpc } from './pullRequestsIpc'
import { registerScheduledIpc } from './scheduledIpc'
import { registerItemsIpc } from './itemsIpc'
import { registerBotsIpc } from './botsIpc'
import { botSessionStarting } from '../bots'
import { registerStreamIpc } from './streamIpc'
import { registerUpdateIpc } from './updateIpc'
import { registerWorktreeIpc } from './worktreeIpc'
import { registerCloneIpc } from './cloneIpc'
import { registerSettingsFileIpc } from './settingsFileIpc'
import { registerMachinesIpc } from './machinesIpc'
import { registerFarDownloadIpc } from './farDownloadIpc'
import { memoryIsLow, onLowMemory } from '../lowMemory'
import { diskIsFull, onDiskFull, savedFileProblems } from '../fileInPlace'

/** Oyakata's own: a question answered in a copy of the chat, over the box. */
const BTW_COMMAND = { name: 'btw', description: 'Ask a side question without interrupting the chat', kind: 'command' as const }

/** Oyakata's own: copies the chat into a new tab (see FORK_CHAT_EVENT). */
const FORK_COMMAND = { name: 'fork', description: 'Copy this conversation to a new chat', kind: 'command' as const }

export function registerIpc(draftAttachments: DraftAttachments): void {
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
    // Its tab put back, a window made for one closes (see settleWindows) rather than show another workbench.
    const closes = !!from.ofTab && openWindows().length > 1 && !!patch.workbenches?.remove?.includes(from.workbenchId ?? '')
    if (typeof own === 'string' && !showing && !closes) from.workbenchId = own
    from.win.webContents.send('state:applied', n)
    if (oldHistory) from.win.webContents.send('state:patched', { set: { settings: set.settings } }, n)
    if (showing && from.workbenchId && !closes) showWorkbenchIn(from, from.workbenchId)
    // Closed by its frame, it calls nothing to the front; its menu shows where the tab went.
    if (closes && !from.puttingBack && !showing && typeof own === 'string') {
      const other = openWindows().find((w) => w !== from && !w.ofTab) ?? openWindows().find((w) => w !== from)!
      showWorkbenchIn(other, own)
      showWindow(other.win)
    } else if (showing && !from.puttingBack) showWindow(showing.win)
    const passed: StatePatch = { ...patch }
    if (Object.keys(set).length) passed.set = set
    else delete passed.set
    // Only what the other windows have to take (a switch of workbench is this window's own).
    // A window whose tab another took closes (see settleWindows): told of it, its page would show some
    // other workbench until then, and wake one that sleeps.
    const going = openWindows().filter((w) => w !== from && w.ofTab && patch.workbenches?.remove?.includes(w.workbenchId ?? ''))
    if (Object.keys(passed).length) sendStatePatch(passed, from, ...going)
    settleWindows()
    openWantedWindows()
  }

  registerFileIpc(ipcMain)
  registerHtmlPreview(ipcMain)
  registerMediaPreview(ipcMain)
  ipcMain.handle('app:info', (): AppInfo => ({ version: app.getVersion(), isDevBuild, defaultUpdateFolder: builtInUpdateFolder() }))
  ipcMain.handle('project:tools', (_e, folder: unknown) => projectTools(folder))
  ipcMain.handle('project:instructions', (_e, folder: unknown) => instructionFiles(folder))
  ipcMain.handle('project:instructions-create', (_e, folder: unknown, name: unknown) => createInstructionFile(folder, name))
  const claudeAgent = () => {
    const state = parseState(appState())
    return { command: vendorCommand(state?.settings, 'claude'), env: { ...process.env, ...vendorEnv(state?.settings, 'claude') }, settings: state?.settings }
  }
  const codexAgent = () => {
    const state = parseState(appState())
    return { command: vendorCommand(state?.settings, 'codex'), env: { ...process.env, ...vendorEnv(state?.settings, 'codex') }, settings: state?.settings, version: app.getVersion() }
  }
  ipcMain.handle('codex-mcp:list', (_e, folder: unknown) => codexMcpList(folder, codexAgent()))
  ipcMain.handle('codex-mcp:change', (_e, folder: unknown, change: CodexMcpChange) => codexMcpChange(folder, change, codexAgent()))
  const mcpName = (name: unknown) => typeof name === 'string' ? name : ''
  ipcMain.handle('mcp:list', (_e, folder: unknown) => mcpList(folder, claudeAgent()))
  ipcMain.handle('mcp:add', (_e, folder: unknown, request: unknown) =>
    mcpAdd(folder, request && typeof request === 'object' ? request as McpAddRequest : {} as McpAddRequest, claudeAgent()))
  ipcMain.handle('mcp:remove', (_e, folder: unknown, name: unknown, scope: unknown) =>
    mcpRemove(folder, mcpName(name), typeof scope === 'string' ? scope as McpScope : undefined, claudeAgent()))
  ipcMain.handle('mcp:login', (_e, folder: unknown, name: unknown) => mcpLogin(folder, mcpName(name), claudeAgent()))
  ipcMain.handle('mcp:logout', (_e, folder: unknown, name: unknown) => mcpLogout(folder, mcpName(name), claudeAgent()))
  ipcMain.handle('mcp:switch', (_e, folder: unknown, name: unknown, enabled: unknown) => mcpSwitch(folder, mcpName(name), enabled === true))
  ipcMain.handle('app:memory', () => {
    const workingSets = app.getAppMetrics().flatMap((metric) => metric.memory ? [metric.memory.workingSetSize] : [])
    return { freeBytes: freeMemory(), totalBytes: totalmem(),
      appWorkingSetBytes: workingSets.length ? workingSets.reduce((total, size) => total + size, 0) * 1024 : null }
  })
  registerUpdateIpc(ipcMain, { quitAfterFileSaves, restartOnceEnded, hostStays: () => { hostState.left = true }, farHostsStay: () => {
    hostState.farHostsStay = true
    stopReconnecting()
    leaveMachineHosts()
  }, HOST_END_WAIT_MS })
  // The page asked first whether to stop working agents (see askToQuit).
  // Linux: the page draws the window's buttons (see createWindow); they press the ☰ menu's actions.
  ipcMain.handle('window:maximized', (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)
  registerPageStorage()
  ipcMain.on('editor:dirty', (e, dirty: boolean, saving: boolean, paths: unknown) => {
    const entry = appWindows.get(e.sender.id)
    if (!entry) return
    entry.hasFileEdits = dirty === true
    entry.editedPaths = Array.isArray(paths) ? paths.filter((p) => typeof p === 'string') : undefined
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
  ipcMain.on('awake:mode', (_e, mode: unknown) => setKeepAwakeMode(keepAwakeMode(parseSettings({ keepAwake: mode }))))
  ipcMain.handle('awake:status', () => keepAwakeStatus())
  ipcMain.handle('login:open', () => openAtLogin())
  ipcMain.handle('login:set-open', (_e, on: unknown) => setOpenAtLogin(on === true))
  // The guide to a first session: shown on the first run only, until seen (see firstRun.ts).
  ipcMain.handle('first-run:get', async () => {
    if (!isFirstRun(app.getPath('userData'), statePath())) return false
    // The window may have opened before the login shell answered. Keep the guide available then.
    const agent = await Promise.race([
      firstSessionAgent(savedSettings()).catch(() => undefined),
      new Promise<undefined>((resolve) => setTimeout(resolve, 250)),
    ])
    return { agent }
  })
  ipcMain.handle('first-run:seen', () => firstRunSeen(app.getPath('userData')))

  // The app's state is the main process's: read from its file once, kept here, and given to each
  // page as it loads (a page loaded again, or after its window was folded, gets it as it is now,
  // though it may not be written yet).
  ipcMain.handle('state:load', (e) => {
    const w = windowOf(e.sender)
    if (w) w.applied = 0
    return stateFor(w)
  })
  ipcMain.handle('state:saved-file-problems', () => savedFileProblems())
  ipcMain.handle('state:disk-full', () => diskIsFull())
  onDiskFull((full) => send('disk:full', full))
  ipcMain.handle('memory:is-low', () => memoryIsLow())
  onLowMemory((low) => send('memory:low', low))
  ipcMain.handle('state:new-pages-before', () => newPagesFromBefore())
  // A page changed it: its patch is applied, written a moment later, and passed on to the other pages.
  ipcMain.on('state:patch', (e, n: unknown, patch: unknown) => {
    const w = windowOf(e.sender)
    if (w && typeof n === 'number' && isStatePatch(patch)) takePatch(w, n, patch)
  })

  ipcMain.on('settings:remember-model', (e, vendor: unknown, model: unknown) => {
    if (!windowOf(e.sender) || typeof model !== 'string') return
    const agent = allVendors().find((v) => v.id === vendor)
    const before = appState() as AppState | null
    if (!agent || !before) return
    const current = { ...before, settings: { ...before.settings, recentModels: savedSettings().recentModels } }
    const next = rememberModel(current, agent.id, model)
    if (next === current) return
    keepState(next)
    const patch: StatePatch = { set: { settings: next.settings } }
    sendStatePatch(patch)
  })

  ipcMain.handle('dialog:pickFolder', async (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return null
    const result = await dialog.showOpenDialog(w, { properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle('folder:real', (_e, folder: unknown) => (typeof folder === 'string' ? placeToKeep(folder) : null))
  setPlaceKeeper((trusted, place) => {
    const before = stateNamingSessions()
    const next = before && notePlaceOfTrusted(before, trusted, place)
    if (!next || next === before) return
    const patch: StatePatch = { set: { settings: next.settings } }
    keepState(applyStatePatch(appState(), patch))
    sendStatePatch(patch)
  })

  // One folder per session, kept when the session is removed. Outside the app's own data, so an agent
  // working there cannot reach the app's state or the sessions' command tokens by going up a folder.
  // (A folder made and then not used stays empty; it costs nothing.)
  ipcMain.handle('scratch:create', () => makeFolder(process.env.OYAKATA_SCRATCH_ROOT || join(homedir(), SCRATCH_PARENT, SCRATCH_FOLDER)))

  registerChatIpc(ipcMain)
  // A whole conversation, once, for handing it to another vendor.
  ipcMain.handle('agent:info-now', (_e, sessionId: unknown) => (typeof sessionId === 'string' && ptys.has(sessionId) ? agentInfoSaid.get(sessionId) ?? null : null))
  ipcMain.handle('agent:codex-info', (_e, threadId: unknown, sessionId: unknown) => {
    if (typeof threadId !== 'string') return null
    const live = typeof sessionId === 'string' ? codexServerPermissions(sessionId, threadId) : undefined
    if (live?.codexActivePermission) return live
    return codexInfoOf(threadId)
  })

  // The window frame, scroll bars and native menus follow the Theme setting.
  ipcMain.on('theme:set', (_e, theme: unknown) => {
    nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system'
  })

  // The app's own menu (the ☰ in the top bar) and its shortcuts.
  ipcMain.on('menu:action', (e, action: unknown) => runMenuAction(action, BrowserWindow.fromWebContents(e.sender)))
  // A workbench in a window of its own; one shown in a window already brings that window to the front.
  ipcMain.on('window:open', (_e, workbenchId: unknown, at: unknown) => {
    const point = at && typeof at === 'object' ? (at as { x?: unknown; y?: unknown }) : null
    if (typeof workbenchId === 'string') openWorkbenchWindow(workbenchId, Number.isFinite(point?.x) && Number.isFinite(point?.y) ? { x: point!.x as number, y: point!.y as number } : undefined)
  })
  ipcMain.on('tab:dragged', (e, tab: unknown) => {
    const { sessionId, workbenchId } = (tab && typeof tab === 'object' ? tab : {}) as { sessionId?: unknown; workbenchId?: unknown }
    tellTabDragged(e.sender.id, typeof sessionId === 'string' && typeof workbenchId === 'string' ? { sessionId, workbenchId } : null)
  })
  ipcMain.handle('window:pointer-outside', () => pointerOutside())
  ipcMain.handle('window:elsewhere', (e) => shownElsewhere(windowOf(e.sender)))
  // A phone's acts this page is to do (see phoneAct), taken once; and each done.
  ipcMain.handle('phone:acts', (e) => phoneActs.take(e.sender.id))
  ipcMain.on('phone:message-not-sent', (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    phoneUnsentAt.set(sessionId, Date.now())
    mobileChanged()
  })
  ipcMain.on('limit:said', (e, sessionId: unknown, limit: unknown) => {
    // Another window drawing it too may have missed what this one did (a hand-off).
    if (typeof sessionId === 'string' && (ownerOf(sessionId) ?? e.sender.id) === e.sender.id) limitSaid(sessionId, parseSessionLimit(limit))
  })
  ipcMain.on('queue:keep', (e, sessionId: unknown, messages: unknown, pause: unknown) => {
    if (typeof sessionId !== 'string') return
    keepQueued(sessionId, e.sender.id, parseQueuedMessages(messages), pause === 'failed' || pause === 'closed' || pause === 'stopped' ? pause : undefined, quitState.agreed && !ptys.has(sessionId))
  })
  ipcMain.handle('queue:take', (e, sessionIds: unknown, anew: unknown) =>
    takeQueuedWithFiles(Array.isArray(sessionIds) ? sessionIds.filter((id): id is string => typeof id === 'string') : [], e.sender.id, anew === true))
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
    const r = result as Partial<{ ok: boolean; sessionId: string; sent: boolean; error: string; inUse: boolean }> | null
    if (typeof n !== 'number') return
    scheduledDone.get(n)?.(
      r?.ok === true && typeof r.sessionId === 'string'
        ? { ok: true, sessionId: r.sessionId, ...(typeof r.sent === 'boolean' ? { sent: r.sent } : {}) }
        : { ok: false, error: typeof r?.error === 'string' ? r.error : 'It could not be started', ...(r?.inUse === true ? { inUse: true as const } : {}) },
    )
  })
  registerScheduledIpc(ipcMain)
  registerItemsIpc(ipcMain)
  registerBotsIpc(ipcMain)
  // A test run looks at the tasks when it says, as if that much time had gone by (from the main
  // process, so it can while the window is folded).
  if (hiddenWindow) (globalThis as { oyakataLookAtScheduled?: (at: number) => Promise<void> }).oyakataLookAtScheduled = lookAtScheduledTasks
  registerMobileIpc(ipcMain, mobilePort)
  // Every running session's status, for a page loading: those other windows draw show in its sidebar too.
  ipcMain.handle('agent:statuses', () => [...statuses].map(([id, s]) => [id, s.status, s.end, s.resetsAt]))
  ipcMain.handle('agent:quiet', () => [...quietNow()])
  ipcMain.handle('session:resources', async () => {
    const room = await readSystemRoom()
    // Another machine's processes are not this computer's: their numbers name others here.
    return { room, processes: [...foundTerminalPids(), ...[...ptys].filter(([, terminal]) => !terminal.machine).map(([id, terminal]) => ({ id, pid: terminal.pid }))], elsewhere: [...ptys].flatMap(([id, terminal]) => (terminal.machine ? [id] : [])) }
  })
  onNotStopped((list) => send('session:not-stopped-changed', list), (id) => sessionById(id)?.title)
  ipcMain.handle('session:not-stopped', () => notStopped())
  ipcMain.handle('session:stop-again', (_e, keys: unknown) => endThemAgain(Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []))
  ipcMain.handle('session:usage', (_e, pids: unknown) => readProcessUsage(Array.isArray(pids) ? pids.filter((pid) => Number.isInteger(pid)) : []))
  ipcMain.handle('host:restart', () => restartHostFromApp())
  ipcMain.handle('host:is-slow', () => hostIsSlow())
  onHostSlow((slow) => send('host:slow', slow))
  ipcMain.handle('machine:reconnecting', () => reconnectingNow())
  ipcMain.handle('machine:reconnect-now', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? reconnectNow(sessionId) : 'ended'))
  // Only a page is told that there is a network again; the system says when the computer wakes.
  ipcMain.on('machine:network-back', networkIsBack)
  powerMonitor.on('resume', networkIsBack)
  // A session to show where another window shows its workbench: that window comes to the front, and shows it.
  ipcMain.on('window:show-session', (_e, workbenchId: unknown, sessionId: unknown, highlight: unknown, find?: unknown) => {
    const w = openWindows().find((o) => o.workbenchId === workbenchId)
    if (!w || typeof sessionId !== 'string') return
    showWindow(w.win)
    const { query, itemId } = (find ?? {}) as Record<string, unknown>
    const search = typeof query === 'string' && query.length <= 200
      ? { query, itemId: typeof itemId === 'string' ? itemId : undefined } : undefined
    w.win.webContents.send('notify:clicked', sessionId, highlight === true, search)
  })
  // The page's language, for the few words the main process shows itself.
  ipcMain.on('language:set', (_e, language: unknown) => {
    ui.language = language === 'ja' ? 'ja' : 'en'
    setTrayWords(trayWords())
    setMenuBar()
  })
  // Keys chosen for shortcuts, as a page sends them (see browser.ts): the settings may be saved a moment later.
  ipcMain.on('browser:shortcut-keys', (_e, raw: unknown) => setMenuBar(validShortcutKeyChoices(raw) ?? {}))
  // The sessions whose agent is in the middle of a turn, written at once on every change, so
  // the list outlives a quit or a crash. The list found at start is what the window asks for.
  ipcMain.handle('working:atStart', () => cutOffNow())
  ipcMain.handle('go-on:waits', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? waitsToGoOn(sessionId) : null))
  // Whose turn it is to be asked to go on, for every window together (see goOnTurns.ts).
  // Never for one that now runs on another machine than the one it was cut off on.
  ipcMain.handle('go-on:turn', (_e, sessionId: unknown, shown: unknown, since: unknown, cutOff: unknown): boolean | 'never' | null => {
    if (typeof sessionId !== 'string') return false
    // Turned off, even while some waited: it is left as it is, for the person to see to.
    if (cutOff === true && !continuesAfterRestart(savedSettings())) {
      noteGoOnTurn(sessionId, true)
      setUnread(sessionId, true, true)
      return null
    }
    return turnToGoOn(sessionId, shown === true, typeof since === 'number' ? since : undefined)
  })
  // Whose turn it is to start, among the agents started in turn, for every window together (see goOnTurns.ts).
  ipcMain.handle('start:turn', (_e, sessionId: unknown, since: unknown): boolean =>
    typeof sessionId === 'string' && startTurn(sessionId, Date.now(), typeof since === 'number' ? since : undefined))
  // What the page shows (the sessions in its panes): those the person can see are read.
  ipcMain.on('attention:shown', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.shown = new Set(ids.slice(0, 256))
    readWorkbench(w)
  })
  // What a folded page kept of its view, for the page that loads next (once).
  ipcMain.handle('app:folded-view', () => {
    const view = foldState.view
    foldState.view = null
    return view
  })
  // A session to show, for a page that has loaded: a notification clicked while the window was
  // folded, or a conversation opened from the command line as the page loaded (showSessionWhenUp).
  // The page is up once it asks: a session to show from then on is sent to it.
  ipcMain.handle('notify:pending', (e) => {
    const w = windowOf(e.sender)
    const opened = w ? showOnLoad.get(w) : undefined
    if (w) {
      showOnLoad.delete(w)
      pagesUp.add(w)
      if (settingsOnLoad.delete(w)) w.win.webContents.send('settings:open')
    }
    const id = opened ?? foldState.clicked
    foldState.clicked = null
    return id
  })
  ipcMain.on('attention:prompt', (_e, id: unknown, source: unknown) => {
    if (typeof id === 'string') notePrompt(id, source)
  })
  ipcMain.on('attention:set-unread', (_e, sessionId: unknown, on: unknown, agentStart: unknown) => {
    if (typeof sessionId === 'string') setUnread(sessionId, on === true, agentStart === true)
  })
  ipcMain.handle('attention:reply-shown', (_e, sessionId: unknown) => replyShown(String(sessionId)))
  ipcMain.on('attention:reply-read', (_e, sessionId: unknown, shown: unknown) => {
    if (typeof sessionId === 'string' && typeof shown === 'number') replyRead(sessionId, shown)
  })
  ipcMain.on('attention:turn-shown', (e, on: unknown) => {
    const w = windowOf(e.sender)
    if (w) setTurnShown(w.win, on === true)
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
  // A notification sound chosen or tried in the settings.
  ipcMain.on('notify:sound', (_e, sound: unknown, volume: unknown) => playSound(sound, volume))
  // Whether the computer shows them, and one to try.
  ipcMain.handle('notify:health', () => notificationHealth())
  ipcMain.handle('notify:test', () => sendTestNotification(playChosenSound()))
  ipcMain.on('notify:settings', () => openNotificationSettings())
  ipcMain.handle('notify:request-missed', () => requestMissed())
  onRequestMissed((missed) => send('notify:request-missed', missed))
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
      badge.overlay = { image, description: n && typeof description === 'string' ? description.slice(0, 100) : '' }
      for (const w of openWindows()) w.win.setOverlayIcon(badge.overlay.image, badge.overlay.description)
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
  // A copy of a file, saved where the person picks (a test run names the place by OYAKATA_SAVE_COPY_TO, as no one is there to pick).
  ipcMain.handle('file:save-copy', async (e, path: unknown, cwd: unknown) => {
    const full = sessionPath(path, cwd)
    if (!full) return 'No file'
    try {
      if (!(await stat(full)).isFile()) return 'Only a file can be saved, not a folder.'
    } catch {
      return 'The file is not there'
    }
    const saveFirst = 'Save your changes before saving a copy.'
    if (editingFile(full)) return saveFirst
    let to = isTestRun() ? process.env.OYAKATA_SAVE_COPY_TO : undefined
    if (!to) {
      const window = BrowserWindow.fromWebContents(e.sender)
      // Ask once, in the native save dialog. Linux needs the explicit overwrite option.
      const options: SaveDialogOptions = {
        defaultPath: join(app.getPath('downloads'), basename(full)),
        properties: ['showOverwriteConfirmation'],
      }
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (picked.canceled || !picked.filePath) return ''
      to = picked.filePath
    }
    // Either file may have been edited in another window while the dialog was open.
    if (editingFile(full)) return saveFirst
    if (sameFolder(full, to)) return ''
    if (editingFile(to)) return 'The destination has unsaved changes. Save them or choose another name.'
    try {
      await copyFile(full, to)
      return ''
    } catch {
      return 'The file could not be saved there.'
    }
  })
  ipcMain.handle('attachment:save', (_e, data: unknown, mime: unknown) => saveAttachment(app.getPath('userData'), data, mime))
  registerDraftAttachmentsIpc(ipcMain, draftAttachments)
  registerBrowserIpc(ipcMain)
  // One the person picked may be on another computer: the dialog went there already.
  const picked = new Set<string>()
  ipcMain.handle('attachment:preview', (_e, path: unknown) => (typeof path === 'string' && picked.has(path) ? imagePreview(path) : localImage(path)))
  // Whether a file a terminal names is there, so only real files get a link. Folders do not count.
  // A link in a chat that another app opens: the page names the app and asks before the second call.
  ipcMain.handle('app-link:app', (_e, url: unknown) => appOfLink(url))
  ipcMain.handle('app-link:open', (_e, url: unknown) => openAppLink(url))
  ipcMain.handle('file:exists', async (_e, path: unknown, cwd: unknown) => {
    if (isFar(cwd)) return (await farNamed(path, cwd)) !== null
    const full = sessionPath(path, cwd)
    if (!full) return false
    try {
      // Not the waiting kind: a slow disk must not stop the app.
      return (await stat(full)).isFile()
    } catch {
      return false
    }
  })
  ipcMain.handle('file:is-folder', async (_e, path: unknown) => isFullPath(path) && stat(path).then((found) => found.isDirectory(), () => false))
  // An image the chat names, to show in the app: a data URL, or null when it is not there,
  // not an image the app shows, or too large (it is then opened as any other file).
  ipcMain.handle('file:image', (_e, path: unknown, cwd: unknown) => {
    if (isFar(path) || isFar(cwd)) return farImage(path, cwd)
    const full = sessionPath(path, cwd)
    return full ? localImage(full) : null
  })
  // A small picture of an image the chat names, for a hover; only inside the session's folder (see imagePeek).
  ipcMain.handle('file:image-peek', (_e, path: unknown, cwd: unknown) => imagePeek(sessionPath(path, cwd), cwd))
  registerChangesIpc(ipcMain, (path) => shell.trashItem(path))
  registerPullRequestsIpc(ipcMain)
  registerWorktreeIpc(ipcMain)
  registerCloneIpc(ipcMain)
  registerSettingsFileIpc(ipcMain)
  registerMachinesIpc(ipcMain)
  registerFarDownloadIpc(ipcMain)
  ipcMain.handle('preview:configurations', async (_event, folder: unknown) => {
    if (typeof folder !== 'string') return { entries: [] }
    try {
      const root = await previewProjectRoot(folder)
      const { entries, problems } = await projectPreviews(root)
      // Only what runs something of the folder asks for trust in it: an address is opened as it is shown.
      return { entries, problems, ...(entries.some((entry) => 'command' in entry) && !(await previewTrusted(root)) ? { trust: madeFrom(root) ?? root } : {}) }
    } catch {
      return { entries: [], invalid: true }
    }
  })
  ipcMain.handle('terminal:trust', (_e, vendor: unknown, folder: unknown, worktree: unknown) =>
    typeof vendor === 'string' && typeof folder === 'string' ? terminalAsksAbout(vendor as VendorId, folder, worktree === true) : null)
  registerHistoryIpc(ipcMain)
  ipcMain.handle('folder:missing', async (e, folders: unknown) => {
    if (!Array.isArray(folders)) return []
    const asked = folders.slice(0, 500)
    // Of those on another machine only sessions' worktrees, which can be made again there.
    const far = asked.filter(isFar)
    const trees = far.length ? new Set(parseState(appState())?.sessions.map((s) => s.worktree?.path)) : null
    if (far.length) showsElsewhere(e.sender)
    return (await Promise.all([missingFolders(asked.filter(isFullPath)), missingFarFolders(far.filter((folder) => trees?.has(folder)))])).flat()
  })
  // Opens a file a session names (a file the chat lists, a link in a terminal) in the app the
  // system has for it. A file that would run when opened (a program, a script, a shortcut) is
  // only shown in its folder: a link in a program's output must never start a program.
  // Returns why it could not, or '' when it did.
  // An image a tool gave, in the program the system picks (to save it, edit it, zoom in).
  // An image a Grok Build reply names (`images/<name>`), as its address; null when its conversation holds none of that name.
  ipcMain.handle('chat-image:grok-named', (_e, conversation: unknown, name: unknown) =>
    typeof conversation === 'string' && typeof name === 'string' ? grokImageNamed(conversation, name) : null,
  )
  // An image of the chat dragged into a message box: the file to name in the message (see chatImagePath).
  ipcMain.handle('chat-image:path', (_e, image: unknown, source: unknown, readAt: unknown) => chatImagePath(image, source, readAt))
  ipcMain.handle('chat-image:open', async (_e, address: unknown) => {
    const file = chatImageFile(address)
    return file ? openLocalPath(file, { path: file, how: 'opened' }) : 'Not an image of the chat'
  })
  // The code editors installed here, to open a file or a session's folder in.
  ipcMain.handle('editors:list', () => installedEditors(hiddenWindow).map(({ id, label }) => ({ id, label })))
  ipcMain.handle('file:pdf', (_e, path: unknown, cwd: unknown) => sessionPdfUrl(sessionPath(path, cwd)))
  ipcMain.handle('file:chat-editor-path', (_e, path: unknown, cwd: unknown) => (isFar(path) || isFar(cwd) ? farNamed(path, cwd) : chatEditorPath(sessionPath(path, cwd), cwd)))
  ipcMain.handle('file:open', async (_e, path: unknown, cwd: unknown, how: unknown, at: unknown) => {
    if (isFar(path)) return openFolderThere(path, how, at)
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
      const place = found.isFile() ? editorPosition(at) : undefined
      return openUrl(editorUrl(editor, full, place), { path: full, how: `opened in ${editor.label}${place ? ` at ${place.line}${place.column ? `:${place.column}` : ''}` : ''}` }).then(
        () => '',
        () => `${editor.label} could not be opened`,
      )
    }
    // A program on macOS is a folder, which starts when opened.
    const onlyShow = found.isFile() ? localFileRunsWhenOpened(full, found.mode) : process.platform === 'darwin' && /\.app$/i.test(full)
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
    if (result.canceled) return []
    for (const path of result.filePaths) picked.add(path)
    return result.filePaths
  })
  // The chat box's pickers: an agent's commands and skills (those a chat with no terminal said it
  // takes, then those on disk), and a folder's files.
  ipcMain.handle('composer:commands', (_e, vendor: unknown, cwd: unknown, sessionId: unknown) =>
    typeof vendor === 'string' && typeof cwd === 'string'
      ? [...(typeof sessionId === 'string' ? [...streamCommands(sessionId), ...acpCommands(sessionId), ...(sessionById(sessionId) && acpForksChat(sessionById(sessionId)!.vendor) ? [FORK_COMMAND, BTW_COMMAND] : [])] : []), ...discoveredCommands(vendor, cwd, typeof sessionId === 'string' ? sessionById(sessionId)?.account?.folder : undefined, typeof sessionId === 'string' ? codexSkills(sessionId) : null)]
      : [],
  )
  ipcMain.handle('composer:acp-command-names', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? acpCommandNames(sessionId) : null))
  ipcMain.handle('composer:files', (_e, cwd: unknown) => (isFar(cwd) ? farAll(cwd) : typeof cwd === 'string' ? folderFiles(cwd) : []))
  ipcMain.handle('files:find-contents', (e, folder: unknown, query: unknown, look: unknown) => (isFar(folder) ? farFindContents(e.sender.id, folder, query, look) : findFileContentsIn(e.sender.id, folder, query, look)))
  ipcMain.handle('agent:messageName', (_e, vendorSessionId: unknown) =>
    typeof vendorSessionId === 'string' ? claudeMessageName(vendorSessionId) : null,
  )

  // The usage breakdown by session: its records are read only while it is open.
  ipcMain.on('usage:breakdown-open', () => startUsageReading())
  ipcMain.on('usage:breakdown-close', () => stopUsageReading())
  ipcMain.handle('usage:breakdown', (_e, from: unknown) => usageBreakdownNow(from))
  ipcMain.handle('usage:read', (e, commands: unknown, force: unknown, refreshAgy: unknown, accounts: unknown, hidden: unknown) => {
    const clean: Partial<Record<VendorId, string>> = {}
    if (commands && typeof commands === 'object') {
      for (const [vendor, command] of Object.entries(commands)) {
        const c = cleanCommand(command)
        if (c) clean[vendor as VendorId] = c
      }
    }
    const folders: Partial<Record<VendorId, string[]>> = {}
    if (accounts && typeof accounts === 'object') {
      for (const [vendor, list] of Object.entries(accounts)) {
        if (Array.isArray(list)) folders[vendor as VendorId] = list.slice(0, ACCOUNTS_MAX).flatMap((f) => accountFolder(vendor as VendorId, f) ?? [])
      }
    }
    const window = appWindows.get(e.sender.id)
    return readUsage(clean, force === true, () => !!window && inFront(window.win), refreshAgy === true,
      accounts === undefined ? undefined : folders, Array.isArray(hidden) ? hidden : [])
  })

  registerAgentCheckIpc(ipcMain)
  ipcMain.handle('shell:wsl-available', () => hasWindowsWslShell())
  ipcMain.handle('shell:git-bash-path', () => findGitBash())

  const { adoptSession, startTerminal, startStream, startCodexServer } = createSessionRuntime()
  registerWorkLocationIpc(ipcMain, { startCodexServer })

  ipcMain.handle('pty:spawn', (e, req: SpawnRequest): SpawnReply | Promise<SpawnReply> => {
    const moving = movingSessions.get(req.sessionId)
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
      if (status) send('agent:status', req.sessionId, status.status, status.source, false, status.end, status.resetsAt)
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
    const start = async (): Promise<SpawnReply> => {
      try {
        if (req.adopt) return await adoptSession(req)
        // A bot's conversation reads its role and memory from its folder as it starts: written now.
        botSessionStarting(req.sessionId)
        // Never a plain shell under the tab of an agent that is gone.
        if (isRemovedAgent(req.vendor)) return { ok: false, error: AGENT_REMOVED }
        return await (req.stream ? startStream(req) : startTerminal(req))
      } catch (err) {
        // Its files could not be written (no room on the disk, say): told as any start that failed,
        // or its tab would say it is starting for good.
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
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
    exitedSessions.delete(req.sessionId)
    if (waitingForTrust.delete(req.sessionId)) mobileChanged()
    void started.then((r) => {
      if (!r.ok && !ptys.has(req.sessionId) && (stops.get(req.sessionId) ?? 0) === stopsAt) {
        exitedSessions.add(req.sessionId)
        // One waiting for its folder to be trusted starts once it is.
        if (r.error !== FOLDER_NOT_TRUSTED) mailNotStartedAgain(req.sessionId)
        else {
          // Nobody may be looking: one started by a schedule, a bot or a phone waits here too.
          waitingForTrust.add(req.sessionId)
          noteStatus(req.sessionId, 'not-started', 'needs-approval', 'trust')
          mobileChanged()
        }
        // Shown in its pane only: kept for when it is asked about later.
        const which = `${req.sessionId} (${req.vendor}${req.stream ? ', chat' : ''}${req.adopt ? ', taken up' : ''})`
        // Its page starts it at once: nothing went wrong.
        if (r.error === STARTED_AGAIN) console.info(`${which} is started again, to load its conversation`)
        else console.warn(`${which} did not start: ${r.error ?? 'no reason given'}`)
      }
    })
    countAgentStart(req.vendor, !!req.stream, req.freshStart, started)
    return started
  })
  registerPtyIpc(ipcMain, { hiddenWindow, killSession, stopSession, endSession, sleepHiddenWorktree })
  // Running already (in the session host since the app last ran, or started by another window):
  // taken up as it runs.
  ipcMain.handle('host:adoptable', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? ptys.has(sessionId) || starting.has(sessionId) || adoptable(sessionId) : false))
  ipcMain.handle('host:agent-ended', (_e, sessionId: unknown) => typeof sessionId === 'string' && agentEndedHere(sessionId))
  // For a session's status: a shared hook the page matched to the session (Grok Build's names
  // none), and a permission prompt answered from the page.
  ipcMain.on('agent:status-hook', (_e, sessionId: unknown, event: unknown) => {
    const e = event as Partial<AgentEvent> | null
    if (typeof sessionId !== 'string' || !e || typeof e !== 'object' || typeof e.name !== 'string') return
    ptys.get(sessionId)?.statusHook({ ...(e as AgentEvent), sessionId: '' })
  })
  ipcMain.on('agent:approval-answered', (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || pendingApprovals().some((r) => r.sessionId === sessionId)) return
    ptys.get(sessionId)?.approvalAnswered()
    streamStillAsks(sessionId)
  })
  ipcMain.on('host:keep-only', (_e, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return
    // A copy standing in for a list not read lacks what came since: what it does not name is not gone.
    if (!stateNamingSessions()) return
    void keepOnlySessions(ids)
    keepTerminalHistoryOf(ids)
  })
  ipcMain.handle('terminal:history', (_e, sessionId: unknown, rows: unknown) => takeTerminalHistory(sessionId, rows))

  ipcMain.on('cli:reply', (_e, id: unknown, reply: unknown) => cliAnswered(id, reply))
  ipcMain.handle('claude:names', () => currentClaudeNames())
  ipcMain.handle('claude:aiTitle', (_e, vendorSessionId: unknown) => claudeAiTitle(vendorSessionId))
  ipcMain.handle('codex:names', () => currentCodexNames())
  ipcMain.handle('approval:pending', () => pendingApprovals())
  ipcMain.handle('session:lastAnswer', async (_e, id: unknown) => {
    const session = typeof id === 'string' ? sessionById(id) : undefined
    // A question is read with what was said just now; a finished turn, as the person's own ended.
    return (session && (await lastAnswer(session, statuses.get(session.id)?.status === 'needs-approval' ? undefined : turnEndedAt(session.id)))) ?? ''
  })
  // The value of a secret goes by this channel and no other: to the file, never to a reply or a log.
  ipcMain.handle('secret:pending', () => pendingSecrets())
  ipcMain.handle('secret:answer', (_e, id: unknown, value: unknown) => answerSecret(id, value))
  ipcMain.handle('browser-access:pending', () => pendingBrowserAccess())
  ipcMain.handle('browser-access:answer', (_e, id: unknown, answer: unknown) => answerBrowserAccess(id, answer))
  ipcMain.handle('approval:answer', (_e, id: string, answer: ApprovalAnswer) => answerApproval(id, answer))
  // Escape or Ctrl+C in the terminal declined the prompt there.
  ipcMain.on('approval:release', (_e, sessionId: string) => releaseSession(sessionId, { hooksOnly: true }))
  ipcMain.on('approval:chats', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.chats = ids
    chatsShownChanged()
    if (terminalWindows.size) readWorkbench(w)
  })
  registerStreamIpc(ipcMain)
  // A chat's files put back as they were before one of its messages, by Claude Code itself (its
  // session stopped first: see the renderer's onRewind). What it said is returned. What the files hold
  // is kept first; when some of it cannot be, nothing is put back until the person has said yes.
  ipcMain.handle('claude:rewind-files', async (_e, req: { sessionId: string; command: string; cwd: string; env?: Record<string, string>; conversation: string; messageId: string; unkeptToo?: boolean }): Promise<{ ok: boolean; output: string; unkept?: string[] }> => {
    const rewind = claudeRewindFilesArgs(req.conversation, req.messageId)
    const there = parsePlace(req.cwd)
    if (rewind && there?.machine) return rewindFilesThere(there.machine, req.cwd, there.path, rewind)
    if (!rewind || !req.cwd || !existsSync(req.cwd)) return { ok: false, output: 'Nothing to put back.' }
    const env = { ...process.env, ...userEnv(req.env), ...CLAUDE_FILE_CHECKPOINTS_ENV }
    if (!(await folderTrusted(savedSettings(), 'claude', req.cwd, env))) return { ok: false, output: TRUST_FIRST }
    let program: { file: string; args: string[] }
    try {
      program = pipeCommand(req.command.trim() || 'claude', env, { args: rewind, cwd: req.cwd })
    } catch (err) {
      return { ok: false, output: err instanceof Error ? err.message : String(err) }
    }
    const files = await claudeTrackedFiles(conversationFile('claude', req.conversation), req.cwd)
    const kept = files ? await keepFilesBefore(req.sessionId, files, req.unkeptToo === true) : { id: null, unkept: [] }
    if (!kept.id && !req.unkeptToo) return { ok: false, output: '', unkept: kept.unkept }
    const done = await new Promise<{ ok: boolean; output: string }>((resolve) => {
      execFileHidden(program.file, program.args, { cwd: req.cwd, env, timeout: 120_000 }, (error, stdout, stderr) =>
        resolve({ ok: !error, output: `${stdout}${stderr}`.trim().slice(0, 2000) }),
      )
    })
    // Even one that failed can have put some of them back.
    if (kept.id) await settleFilesBefore(kept.id)
    send('files-before:changed')
    return done
  })
  ipcMain.handle('claude:other-changes', (_e, conversation: unknown, messageId: unknown, paths: unknown) =>
    typeof conversation === 'string' && isValidVendorSessionId(messageId) && Array.isArray(paths) && paths.every((p) => typeof p === 'string')
      ? otherChangesIn(conversationFile('claude', conversation), messageId, paths) : {})
  ipcMain.handle('files-before:of', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? filesBeforeOf(sessionId) : null))
  ipcMain.handle('files-before:bring-back', async (_e, id: unknown, over: unknown) => {
    const result = await bringFilesBack(String(id), over === true, (path) => shell.trashItem(path))
    if (!('changed' in result)) send('files-before:changed')
    return result
  })
  ipcMain.handle('files-before:drop', async (_e, sessionId: unknown) => {
    if (typeof sessionId === 'string') await dropFilesBefore(sessionId)
    send('files-before:changed')
  })
}
