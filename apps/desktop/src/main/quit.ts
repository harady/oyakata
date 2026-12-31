// Quitting: asked first while agents work, and after the file edits a window holds; and what is
// stopped, written or left to the session host once it was agreed to.
import { app, BrowserWindow, dialog, ipcMain, Notification, powerMonitor } from 'electron'
import { existsSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { ALONE_VAR, NOT_BEGUN } from './updateAlone'
import { leaveAll, releaseAll } from './approvals'
import { stateWriteOnItsWay, workingWriteOnItsWay, writeStateNow, writeWorkingNow } from './appState'
import { stopAsks } from './ask'
import { unwatchAllChats } from './chatWatch'
import { stopWatchingClaudeNames } from './claudeNames'
import { stopWatchingCodexNames } from './codexNames'
import { stopAllCodexWatches } from './codexSessions'
import type { DraftAttachments } from './draftAttachments'
import { stopArchiveCommands } from './archiveCommand'
import { endPseudoconsoles, stopHiddenRuns } from './hiddenRun'
import { appState, savedSettings } from './appState'
import { continuesAfterRestart } from '@oyakata/core'
import { processHasChild, runningBeyondHooks } from './quitBusy'
import { stopKeepAwake } from './keepAwake'
import { allPagesWithDrafts } from './pageLeaving'
import { type AppWindow, closesToTray, hiddenWindow, openWindows, ptys, say, statuses } from './mainContext'
import { stopMobile, unserveMobile } from './mobile'
import { stopFarDownloads } from './farDownload'
import { holdQuit, quitHeld } from './quitHold'
import { setRelay } from './relay'
import { stopScheduledTasks } from './scheduledTasks'
import { hooksDir, hookSetup, removeQuietly } from './sessionHooks'
import { stopReconnecting } from './machineBack'
import { leaveSessionHost, sessionHostRunning, stopMachineHostsAndWait, stopSessionHostAndWait } from './sessionHost'
import { keepMailForNextStart } from './sessionMail'
import { stopBotWakes } from './botWakes'
import { stopPullRequestWatches } from './pullRequestWatching'
import { stopLookArounds } from './lookAround'
import { stopMemoryTidies } from './memoryTidy'
import { saveTerminalHistoryNow } from './terminalHistory'
import { stopTray } from './tray'
import { stopUpdateAlone } from './updateAloneHere'
import { lookBeforeInstallOnQuit, stopUpdater } from './updater'
import { showWindow } from './windowManager'
import { closeSideChats } from './sideChats'

/**
 * Quitting stops every agent. When one is working (as its hooks say), the page asks once
 * whether to stop it; it says it is asking, or a page that does not answer (stuck, gone, or slow)
 * would keep the app from quitting, so without that word in a few seconds the app asks itself.
 */
export const quitState = { agreed: false, asked: false, sessionEnds: false, farHostsStopped: false, unserved: false }
/** When the system last said that it shuts down or signs out. It can still be called off, by another app say: taken so after a minute. */
let systemEndsAt = -Infinity
const SYSTEM_ENDS_MS = 60_000
export function noteSystemEnds(): void {
  systemEndsAt = Date.now()
}
/** Whether the app goes, or the system with it: the sessions end then, which is no news to anyone. */
export const goingAway = (): boolean => quitState.agreed || Date.now() - systemEndsAt < SYSTEM_ENDS_MS
const QUIT_ASK_WAIT_MS = 3_000
let quitAskTimer: ReturnType<typeof setTimeout> | null = null
/** Whether the page's answer is waited for: what it says once the app asks itself comes too late. */
let pageAsks = false

export function confirmDiscardFileEdits(w: BrowserWindow): boolean {
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), 'Discard unsaved file edits?']
    return !test.oyakataTestMainSayNo
  }
  return dialog.showMessageBoxSync(w, {
    type: 'question',
    message: say('Discard unsaved file edits?', '未保存のファイルの変更を破棄しますか？'),
    buttons: say(['Cancel', 'Discard'], ['キャンセル', '破棄']),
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

export function finishFileSaves(entry: AppWindow): void {
  const saves = entry.fileSaves
  entry.fileSaves = undefined
  saves?.finish()
}

/** How long quitting, once agreed to, waits for a page to say its files are saved: one that never does is not waited for again. */
const FILE_SAVES_WAIT_MS = 10_000

/** The files the windows are saving now, waited for; null with none. */
function savingFiles(): Promise<unknown> | null {
  const saving = openWindows().flatMap((entry) => (entry.fileSaves ? [{ entry, saves: entry.fileSaves }] : []))
  if (!saving.length) return null
  // Only those waited for here: a window may be done with them, and saving others, by then.
  const late = setTimeout(() => {
    for (const { entry, saves } of saving) if (entry.fileSaves === saves) finishFileSaves(entry)
  }, FILE_SAVES_WAIT_MS)
  return Promise.all(saving.map(({ saves }) => saves.done)).then(() => clearTimeout(late))
}

/** Asks before pages of the browser holding something unsaved go with the app. */
async function mayLeavePages(names: string[]): Promise<boolean> {
  if (!names.length || quitState.sessionEnds) return true
  const pages = names.join(', ')
  const message = say(`Leave ${pages}? Changes you made may not be saved.`, `${pages} を離れますか？変更が保存されない可能性があります。`)
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), message]
    return !test.oyakataTestMainSayNo
  }
  showWindow()
  const asked = { type: 'question' as const, message, buttons: say(['Quit', 'Cancel'], ['終了', 'キャンセル']), defaultId: 1, cancelId: 1, noLink: true }
  return (await dialog.showMessageBox(asked)).response === 0
}

let quitAskingPages = false
let quitWaitingForFileSaves = false
let leavingAfterFileSaves = false

/** Wait for the renderer to report the final draft state before offering to discard it. */
export function quitAfterFileSaves(quit: () => void): void {
  if (quitState.agreed || quitWaitingForFileSaves || quitAskingPages) return
  const saves = openWindows().flatMap((entry) => entry.fileSaves ? [entry.fileSaves.done] : [])
  if (saves.length) {
    quitWaitingForFileSaves = true
    void Promise.all(saves).then(() => {
      quitWaitingForFileSaves = false
      quitAfterFileSaves(quit)
    })
    return
  }
  const goOn = () => {
    if (!allowDiscardOnQuit()) return forgetQuitQuestion()
    quitState.agreed = true
    quit()
  }
  const pages = allPagesWithDrafts()
  if (!pages) return goOn()
  quitAskingPages = true
  void pages.then(mayLeavePages).catch(() => true).then((yes) => {
    quitAskingPages = false
    if (quitState.agreed) return
    if (yes) goOn()
    else forgetQuitQuestion()
  })
}

export function quitNow(): void {
  quitAfterFileSaves(() => app.quit())
}

export function askToQuit(): void {
  // No page to ask (the window folded, or its page gone), or several windows (each page knows
  // the sessions it draws, the main process all of them): asked here, from the statuses.
  const open = openWindows()
  const w = open.length === 1 ? open[0]!.win : null
  if (!w || w.webContents.isCrashed()) return askHere()
  if (quitState.asked) return
  quitState.asked = true
  pageAsks = true
  quitAskTimer = setTimeout(() => {
    forgetQuitQuestion()
    askHere()
  }, QUIT_ASK_WAIT_MS)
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
  const byHooks = [...statuses].filter(([, s]) => s.source === 'hooks' && (s.status === 'working' || s.status === 'needs-approval' || s.status === 'background')).map(([id]) => id)
  const running = runningOnQuit()
  const n = new Set([...byHooks, ...running]).size
  if (!n) return quitNow()
  if (quitState.asked) return
  quitState.asked = true
  const message = running.length || !continuesAfterRestart(savedSettings())
    ? say(
      n === 1 ? '1 session is working or running a command. Quit anyway? It stops now.' : `${n} sessions are working or running a command. Quit anyway? They stop now.`,
      `${n} 件のセッションで、作業かコマンドが動いています。それでも終了しますか？いったん止まります。`,
    )
    : say(
      n === 1
        ? '1 session is working. Quit anyway? It stops now, and is asked to go on when Oyakata starts again.'
        : `${n} sessions are working. Quit anyway? They stop now, and are asked to go on when Oyakata starts again.`,
      `${n} 件のセッションが作業中です。それでも終了しますか？いったん止まり、次に Oyakata を起動したときに、続きを頼みます。`,
    )
  const answered = (yes: boolean) => {
    quitState.asked = false
    if (yes) quitNow()
  }
  if (hiddenWindow) {
    const test = globalThis as { oyakataTestMainQuestions?: string[]; oyakataTestMainSayNo?: boolean }
    test.oyakataTestMainQuestions = [...(test.oyakataTestMainQuestions ?? []), message]
    return answered(!test.oyakataTestMainSayNo)
  }
  void dialog
    .showMessageBox({ type: 'question', message, buttons: say(['Quit', 'Cancel'], ['終了', 'キャンセル']), defaultId: 1, cancelId: 1, noLink: true })
    .then((r) => answered(r.response === 0), () => answered(false))
}

/** The page went away or loaded again while it asked: its answer will not come. */
export function forgetQuitQuestion(): void {
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  pageAsks = false
  quitState.asked = false
}

/**
 * Linux: the sessions quitting cuts off besides those whose hooks say they work (see quitBusy.ts).
 * None elsewhere, where the app asks as it did.
 */
export function runningOnQuit(): string[] {
  if (process.platform !== 'linux') return []
  const sessions = (appState() as { sessions?: { id?: unknown; vendor?: unknown }[] } | null)?.sessions ?? []
  const vendors = new Map(sessions.flatMap((s) => (typeof s.id === 'string' && typeof s.vendor === 'string' ? [[s.id, s.vendor] as const] : [])))
  return runningBeyondHooks({
    terminals: [...ptys].map(([id, t]) => ({ id, pid: t.pid, machine: t.machine })),
    vendorOf: (id) => vendors.get(id),
    statusOf: (id) => statuses.get(id),
    hasChild: (pid) => processHasChild(pid),
  })
}
ipcMain.handle('app:quit-running', () => runningOnQuit())

// The page is about to ask: the app waits for the answer, and the window, which may be closed
// to its icon, comes back to show the question. False when it comes too late, and is not to ask.
ipcMain.handle('app:quit-asking', () => {
  if (!pageAsks) return false
  if (quitAskTimer) clearTimeout(quitAskTimer)
  quitAskTimer = null
  showWindow()
  return true
})
ipcMain.on('app:quit-answer', (_e, answer: unknown) => {
  if (!pageAsks) return
  forgetQuitQuestion()
  if (answer === true) quitNow()
})

/** How long quitting waits for the session host to end (an update may be installed next). */
export const HOST_END_WAIT_MS = 5_000
/** How long quitting waits, at most, to be told the hosts of other machines stopped (all at once). */
const FAR_HOST_END_WAIT_MS = 3_000
/** How long quitting waits for the commands it stopped to end: it goes on then, whatever they do. */
const COMMANDS_END_WAIT_MS = 2_000
let commandsEnded = false

/** Ends the commands run out of sight before the app does, once (see endPseudoconsoles), the scheduled tasks stopped first; null when there is nothing to wait for. */
function endHiddenCommands(): Promise<void> | null {
  if (commandsEnded) return null
  commandsEnded = true
  stopScheduledTasks()
  return endPseudoconsoles(COMMANDS_END_WAIT_MS)
}

/**
 * Restarting to update, once agreed to: what has to end first, the commands run out of sight and the
 * files begun to be saved meanwhile too, then `restart`, which starts the installer. Quitting waits
 * for it, so the app is not gone before.
 */
export function restartOnceEnded(ending: Promise<unknown>, restart: () => void): void {
  const commands = endHiddenCommands()
  const all = async () => {
    await Promise.all([ending, commands])
    for (let saves = savingFiles(); saves; saves = savingFiles()) await saves
  }
  holdQuit(all(), restart)
}

/**
 * The restart to update let go of what runs apart and the installer did not begin: taking each back
 * would miss some, so the app starts again, in the same version, and quits the way it was agreed to.
 * An AppImage is started from its own file; with that gone, the app stays.
 */
export function startAgain(version: string): void {
  const appImage = process.env.APPIMAGE
  if (startingAgain || (appImage && !existsSync(appImage))) return
  startingAgain = true
  const args = process.argv.slice(1).filter((arg) => arg !== '--updated' && !arg.startsWith(NOT_BEGUN))
  // One taken with nobody there comes back with no window, as after an update (see backFromUpdateAlone).
  args.push(NOT_BEGUN + version, ...(process.env[ALONE_VAR] === '1' ? ['--updated'] : []))
  app.relaunch({ args, ...(appImage ? { execPath: appImage } : {}) })
  app.quit()
}
let startingAgain = false

/**
 * The session host on quitting: tests leave it running with its terminals, to be found again
 * (`keepSessionsOnQuit`); `left` once it has been told it stays (see keepSessionsOnQuit and update:restart).
 */
export const hostState = { keepSessionsOnQuit: process.env.OYAKATA_KEEP_SESSIONS === '1', left: false, farHostsStay: false }

/** Windows is shutting down or signing out, and ends the app next: what waits to be written is written at once. */
export function writeAsSessionEnds(): void {
  keepMailForNextStart()
  writeStateNow()
  writeWorkingNow()
  saveTerminalHistoryNow()
}

/**
 * What quitting does once it was agreed to: what is held and written goes first, then the sessions
 * stop (or are left to the session host) and what the app runs is stopped. Set up as the app starts,
 * once it knows whether it is the first instance; a hidden check's owner is watched from then on.
 */
export function registerQuitCleanup(isFirstInstance: boolean, draftAttachments: DraftAttachments): void {
  // macOS and Linux say so to the app, Windows to its windows (see windowManager.ts).
  if (process.platform !== 'win32') powerMonitor.on('shutdown', noteSystemEnds)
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
      hostState.keepSessionsOnQuit = false
      quitState.agreed = true
      setTimeout(() => app.exit(1), HOST_END_WAIT_MS + 5_000).unref()
      app.quit()
    })
    owner.unref()
  }

  app.on('before-quit', (e) => {
    if (!isFirstInstance) return
    if (!quitState.agreed) {
      e.preventDefault()
      askToQuit()
      return
    }
    // Windows shutting down is not held up; else one wait at a time, and what comes after it once.
    if (quitHeld() && !quitState.sessionEnds) {
      e.preventDefault()
      return
    }
    const waitFor = (what: Promise<unknown>) => {
      e.preventDefault()
      holdQuit(what, () => app.quit())
    }
    // Begun while something else was waited for: the app was agreed to quit, and its windows are still there.
    const saves = quitState.sessionEnds ? null : savingFiles()
    if (saves) return waitFor(saves)
    // Nothing half downloaded is left behind.
    const downloads = quitState.sessionEnds ? null : stopFarDownloads()
    if (downloads) return waitFor(downloads)
    // Before the sessions stop, or are left to the host: what is held for them waits for the next start.
    keepMailForNextStart()
    // No bot is woken as the app goes: what is kept for them waits for the next start.
    stopBotWakes()
    stopPullRequestWatches()
    // A bot looking around stops, and what it would suggest is dropped.
    stopLookArounds()
    closeSideChats()
    stopMemoryTidies()
    // A write of the state still on its way finishes first, so the one made as the app quits is
    // the last (an earlier one put in place after it would undo what came since). What is not
    // written yet is written then.
    const stateWriting = stateWriteOnItsWay()
    if (stateWriting) return waitFor(stateWriting)
    // Likewise the list of the turns to go on with at the next start.
    const workingWriting = workingWriteOnItsWay()
    if (workingWriting) return waitFor(workingWriting)
    const draftWrites = draftAttachments.flushing()
    if (draftWrites) return waitFor(draftWrites)
    // An update that cannot be installed is not begun: it would leave the app in pieces.
    const looking = quitState.sessionEnds ? null : lookBeforeInstallOnQuit()
    if (looking) return waitFor(looking)
    // What Tailscale serves of the phone's page is undone as the page goes.
    // Windows shutting down is not held up for it.
    if (!quitState.unserved) {
      quitState.unserved = true
      const unserving = quitState.sessionEnds ? null : unserveMobile()
      if (unserving) return waitFor(unserving)
    }
    // Left running for the next start (only in tests for now): its terminals, and their settings
    // files, stay. Quitting goes on once the host has been told.
    if (hostState.keepSessionsOnQuit && !hostState.left) {
      hostState.left = true
      // Tests: an app that lasts a little after leaving, as one that starts an update's installer does.
      const linger = Number(process.env.OYAKATA_TEST_LINGER_MS) || 0
      return waitFor(leaveSessionHost(null).then(() => new Promise((done) => setTimeout(done, linger))))
    }
    // Windows shutting down is not held up for it.
    const ending = quitState.sessionEnds ? null : endHiddenCommands()
    if (ending) return waitFor(ending)
    if (hostState.left) {
      // The host's endpoint stays with it: the Grok relay's note of it too.
      writeStateNow()
      writeWorkingNow()
      saveTerminalHistoryNow()
      stopTray()
      ptys.clear()
      leaveAll()
      hookSetup.ownHookServer?.close()
      stopAllCodexWatches()
      stopWatchingClaudeNames()
      stopWatchingCodexNames()
      unwatchAllChats()
      stopUpdater()
      stopUpdateAlone()
      stopKeepAwake()
      stopAsks()
      stopHiddenRuns()
      stopArchiveCommands()
      return
    }
    // The hosts of other machines stop, their sessions with them, as this computer's does; but not
    // for an update, which changes nothing there: the new version takes them up as they run.
    // Windows shutting down is not held up for them.
    if (!quitState.farHostsStopped && !hostState.farHostsStay) {
      quitState.farHostsStopped = true
      stopReconnecting()
      return waitFor(stopMachineHostsAndWait(quitState.sessionEnds ? 0 : FAR_HOST_END_WAIT_MS))
    }
    // The session host ends first: an update installed on quitting must not find the app's
    // files held by it. Quitting goes on once it has ended (or after a few seconds).
    if (sessionHostRunning()) return waitFor(stopSessionHostAndWait(HOST_END_WAIT_MS))
    writeStateNow()
    writeWorkingNow()
    saveTerminalHistoryNow()
    stopTray()
    // Those on other machines that stay for an update are left to their hosts there, and what they
    // asked is left unanswered, for the new version to ask again.
    const staying = new Set(hostState.farHostsStay ? [...ptys].filter(([, p]) => p.machine).map(([id]) => id) : [])
    for (const [id, p] of ptys) if (!staying.has(id)) p.kill()
    ptys.clear()
    releaseAll(staying)
    hookSetup.ownHookServer?.close()
    stopAllCodexWatches()
    stopWatchingClaudeNames()
    stopWatchingCodexNames()
    unwatchAllChats()
    stopUpdater()
    stopUpdateAlone()
    stopKeepAwake()
    stopAsks()
    stopHiddenRuns()
    stopArchiveCommands()
    // The relay is told this computer has gone, so its phones are told at once.
    setRelay(false)
    stopMobile()
    stopScheduledTasks()
    removeQuietly(hooksDir())
  })

  app.on('window-all-closed', () => {
    // A window folded by its icon: the app runs on with none.
    if (closesToTray) return
    if (process.platform !== 'darwin') app.quit()
  })
}

/**
 * The last window closed on Linux, with no icon to fold the app to: the app goes, and its sessions
 * run on in the session host, found again when it starts. Quit completely (in the app's menu) stops
 * them, as it asks. False where it is not so (another system, no host to run them): asked as before.
 * Checks close windows to end the app, so only one that asks for it (OYAKATA_LEAVE_ON_CLOSE).
 * `closeAgain`: closes the window again, once the files it is saving are saved (see savingFiles).
 */
export function leaveSessionsOnClose(closeAgain: () => void = () => {}): boolean {
  if (process.platform !== 'linux' || !sessionHostRunning() || quitState.agreed) return false
  if (hiddenWindow && process.env.OYAKATA_LEAVE_ON_CLOSE !== '1') return false
  // Files being saved are waited for, as on quitting: asked now, a save under way would read as an edit to discard.
  const saving = savingFiles()
  if (saving) {
    if (!leavingAfterFileSaves) {
      leavingAfterFileSaves = true
      void saving.then(() => {
        leavingAfterFileSaves = false
        closeAgain()
      })
    }
    return true
  }
  // Unsaved file edits are asked about as on quitting; kept, the window stays.
  if (!allowDiscardOnQuit()) return true
  hostState.keepSessionsOnQuit = true
  quitState.agreed = true
  tellSessionsRunOn()
  app.quit()
  return true
}

/** The first time the sessions are left running, it says so, and how to stop them. */
function tellSessionsRunOn(): void {
  const told = join(app.getPath('userData'), 'told-of-closing')
  if (existsSync(told)) return
  const title = 'Oyakata'
  const body = say(
    'Sessions keep running. Scheduled tasks, bots and the phone page stop until Oyakata is opened again. To stop the sessions, open Oyakata, then ☰ → File → Quit completely.',
    'セッションは動き続けます。予定・ボット・スマートフォンは、次に開くまで止まります。セッションを止めるときは Oyakata を開き、☰ → ファイル → 完全に終了',
  )
  // A check is shown nothing: it sees the note that it was said.
  if (!hiddenWindow && Notification.isSupported()) new Notification({ title, body }).show()
  try {
    writeFileSync(told, '')
  } catch {
    // Not kept: it is said again next time.
  }
}
