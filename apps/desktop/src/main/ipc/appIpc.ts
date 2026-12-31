// Everything the pages ask the main process for, registered as the app gets ready. Each area has its
// own file here; what stays in this one is the state, the app itself and what belongs to no area.
// A new area gets a file of its own, so that changes to different parts of the app do not meet.
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } from 'electron'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { continuesAfterRestart, notePlaceOfTrusted, allVendors, applyStatePatch, type AppSettings, type AppState, isMailNotNow, SCRATCH_FOLDER, SCRATCH_PARENT, isStatePatch, keepAwakeMode, parseSettings, parseSessionLimit, parseState, patchWithoutSetting, rememberModel, type StatePatch } from '@oyakata/core'
import type { AppInfo } from '../../shared/api'
import { placeToKeep, setPlaceKeeper } from '../folderTrust'
import { makeFolder } from '../madeFolders'
import { appState, cutOffNow, keepState, newPagesFromBefore, noteGoOnTurn, savedSettings, sessionById, stateNamingSessions, statePath, waitsToGoOn } from '../appState'
import { lastAnswer } from '../sessionRead'
import { quietNow } from '../quietSessions'
import { setUnread, turnEndedAt } from '../attention'
import { codexInfoOf } from '../chatWatch'
import { codexServerPermissions } from '../codexAppServerSessions'
import { claudeAiTitle } from '../claudeAiTitle'
import { currentClaudeNames } from '../claudeNames'
import { cliAnswered } from '../cli'
import { registerWorkLocationIpc } from '../workLocation'
import { currentCodexNames } from '../codexNames'
import { isFar } from '../farFiles'
import { showsElsewhere } from '../farPages'
import { missingFarFolders } from '../farWorktrees'
import type { DraftAttachments } from '../draftAttachments'
import { registerFileIpc } from '../files'
import { firstRunSeen, isFirstRun } from '../firstRun'
import { firstSessionAgent } from '../agentPresence'
import { freeMemory } from '../freeMemory'
import { readSystemRoom, startTurn } from '../goOnTurns'
import { turnToGoOn } from '../waitedForMachine'
import { restartHostFromApp } from '../hostRestart'
import { dismissStopped, hostStoppedNow, resumeStopped, watchHostStopped } from '../hostStopped'
import { registerHtmlPreview } from '../htmlPreview'
import { registerMediaPreview } from '../mediaPreview'
import { keepAwakeStatus, setKeepAwakeMode } from '../keepAwake'
import { setSpellCheck } from '../spellCheck'
import { openAtLogin, setOpenAtLogin } from '../openAtLogin'
import { agentInfoSaid, type AppWindow, appWindows, closesToTray, hiddenWindow, isDevBuild, mobilePort, openWindows, phoneActs, phoneUnsentAt, ptys, send, sendStatePatch, statuses, windowOf } from '../mainContext'
import { mobileChanged } from '../mobile'
import { limitSaid } from '../sessionLimits'
import { keepQueued, parseQueuedMessages, takeQueuedWithFiles } from '../queuedMessages'
import { scheduledDone, scheduledQueue } from '../pageActs'
import { registerPageStorage } from '../pageStorage'
import { isFullPath } from '../pathChecks'
import { finishFileSaves, HOST_END_WAIT_MS, hostState, notQuittingAfterAll, quitAfterFileSaves, quitState, restartOnceEnded } from '../quit'
import { lookNow as lookAtScheduledTasks } from '../scheduledTasks'
import { readProcessUsage } from '../processUsage'
import { networkIsBack, reconnectingNow, reconnectNow, resumeReconnecting, stopReconnecting } from '../machineBack'
import { machinePlace } from '../machineSessions'
import { foundTerminalPids, hostIsSlow, leaveMachineHosts, machineConnection, onHostSlow, rejoinMachineHosts } from '../sessionHost'
import { endThemAgain, notStopped, onNotStopped } from '../notStopped'
import { createSessionRuntime, endSession, killSession, sleepHiddenWorktree, stopSession } from '../sessionRuntime'
import { findGitBash, hasWindowsWslShell } from '../shellLaunch'
import { builtInUpdateFolder } from '../updater'
import { ownerOf } from '../viewers'
import { foldLater, openWantedWindows, settleWindows, showWindow, showWorkbenchIn, stateFor } from '../windowManager'
import { missingFolders } from '../worktrees'
import { registerAgentCheckIpc } from './agentCheckIpc'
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
import { registerStreamIpc } from './streamIpc'
import { registerUpdateIpc } from './updateIpc'
import { registerWorktreeIpc } from './worktreeIpc'
import { registerCloneIpc } from './cloneIpc'
import { registerSettingsFileIpc } from './settingsFileIpc'
import { registerMachinesIpc } from './machinesIpc'
import { registerFarDownloadIpc } from './farDownloadIpc'
import { memoryIsLow, onLowMemory } from '../lowMemory'
import { diskIsFull, onDiskFull, savedFileProblems } from '../fileInPlace'
import { registerAgentToolsIpc } from './agentToolsIpc'
import { registerWindowIpc } from './windowIpc'
import { registerNoticesIpc } from './noticesIpc'
import { registerSessionFilesIpc } from './sessionFilesIpc'
import { registerUsageIpc } from './usageIpc'
import { registerSessionStartIpc } from './sessionStartIpc'
import { registerQuestionsIpc } from './questionsIpc'
import { registerFilesBeforeIpc } from './filesBeforeIpc'

export function registerIpc(draftAttachments: DraftAttachments): void {
  /**
   * A window's change to the state: applied, written a moment later, and passed on to the other
   * windows, each told how many of its own patches came before it. The workbench a window shows is
   * its own: kept as the state's (the one the app opens with next), but not passed on.
   */
  function takePatch(from: AppWindow, n: number, sent: StatePatch): void {
    const now = appState()
    // Only the main process records model choices.
    const patch = patchWithoutSetting(sent, 'recentModels')
    const { activeWorkbenchId: own, ...set } = patch.set ?? {}
    // Settings sent whole, where the window had none, can carry an older copy of that history.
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
  registerAgentToolsIpc(ipcMain)
  ipcMain.handle('app:memory', () => {
    const workingSets = app.getAppMetrics().flatMap((metric) => metric.memory ? [metric.memory.workingSetSize] : [])
    return { freeBytes: freeMemory(), totalBytes: totalmem(),
      appWorkingSetBytes: workingSets.length ? workingSets.reduce((total, size) => total + size, 0) * 1024 : null }
  })
  registerUpdateIpc(ipcMain, { quitAfterFileSaves, restartOnceEnded, hostStays: () => { hostState.left = true }, farHostsStay: () => {
    hostState.farHostsStay = true
    stopReconnecting()
    leaveMachineHosts()
  }, notRestarted: () => {
    notQuittingAfterAll()
    rejoinMachineHosts()
    resumeReconnecting()
  }, HOST_END_WAIT_MS })
  registerWindowIpc(ipcMain)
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
  ipcMain.on('spelling:check', (_e, on: unknown) => setSpellCheck(on !== false))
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
  watchHostStopped()
  ipcMain.handle('host:stopped-now', () => hostStoppedNow())
  ipcMain.on('host:resume-stopped', () => resumeStopped())
  ipcMain.on('host:dismiss-stopped', () => dismissStopped())
  ipcMain.handle('host:is-slow', () => hostIsSlow())
  onHostSlow((slow) => send('host:slow', slow))
  ipcMain.handle('machine:reconnecting', () => reconnectingNow())
  ipcMain.handle('machine:connected', (_e, place: unknown) => {
    const there = typeof place === 'string' ? machinePlace(place) : null
    return !there || machineConnection(there.machine) !== null
  })
  ipcMain.handle('machine:reconnect-now', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? reconnectNow(sessionId) : 'ended'))
  // Only a page is told that there is a network again; the system says when the computer wakes.
  ipcMain.on('machine:network-back', networkIsBack)
  powerMonitor.on('resume', networkIsBack)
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
  registerNoticesIpc(ipcMain)
  registerSessionFilesIpc(ipcMain)
  registerDraftAttachmentsIpc(ipcMain, draftAttachments)
  registerBrowserIpc(ipcMain)
  registerChangesIpc(ipcMain, (path) => shell.trashItem(path))
  registerPullRequestsIpc(ipcMain)
  registerWorktreeIpc(ipcMain)
  registerCloneIpc(ipcMain)
  registerSettingsFileIpc(ipcMain)
  registerMachinesIpc(ipcMain)
  registerFarDownloadIpc(ipcMain)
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

  registerUsageIpc(ipcMain)

  registerAgentCheckIpc(ipcMain)
  ipcMain.handle('shell:wsl-available', () => hasWindowsWslShell())
  ipcMain.handle('shell:git-bash-path', () => findGitBash())

  const { adoptSession, startTerminal, startStream, startCodexServer } = createSessionRuntime()
  registerWorkLocationIpc(ipcMain, { startCodexServer })
  registerSessionStartIpc(ipcMain, { adoptSession, startTerminal, startStream })
  registerPtyIpc(ipcMain, { hiddenWindow, killSession, stopSession, endSession, sleepHiddenWorktree })

  ipcMain.on('cli:reply', (_e, id: unknown, reply: unknown) => cliAnswered(id, reply))
  ipcMain.handle('claude:names', () => currentClaudeNames())
  ipcMain.handle('claude:aiTitle', (_e, vendorSessionId: unknown) => claudeAiTitle(vendorSessionId))
  ipcMain.handle('codex:names', () => currentCodexNames())
  registerQuestionsIpc(ipcMain)
  ipcMain.handle('session:lastAnswer', async (_e, id: unknown) => {
    const session = typeof id === 'string' ? sessionById(id) : undefined
    // A question is read with what was said just now; a finished turn, as the person's own ended.
    return (session && (await lastAnswer(session, statuses.get(session.id)?.status === 'needs-approval' ? undefined : turnEndedAt(session.id)))) ?? ''
  })
  registerStreamIpc(ipcMain)
  registerFilesBeforeIpc(ipcMain)
}
