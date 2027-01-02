// The app's windows: making them, showing them, folding the last one closed to its icon, the
// workbench each shows, their icon and title, and the computer's notifications.
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen } from 'electron'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type AppState, goesBackWhenClosed, isWorkbenchColor, outsideWindows, placeForDrop, problemReportDraft, problemReportUrl, themeSetting, WINDOW_DEFAULT_SIZE, WINDOW_MIN_SIZE, type WindowPlace, type Workbench, WORKBENCH_COLOR_HEX } from '@oyakata/core'
import { TERMINAL_WINDOW_PREFIX } from '../shared/api'
import { aboutFacts, showAbout } from './about'
import { logsFolder } from './appLog'
import { appState, savedSettings } from './appState'
import type { AttentionNote } from './attention'
import { agentInBrowser } from './agentBrowser'
import { guardWebviews } from './browser'
import { acpUnwatchPage } from './acpSessions'
import { unwatchChatsOf } from './chatWatch'
import { agentVersionLines, saveDiagnosticBundle } from './diagnostics'
import { farDownloadsGoing } from './farDownload'
import { appPage } from './ipcGuard'
import { type AppWindow, appWindows, baseWindowTitle, closesToTray, hiddenWindow, leadWindow, openWindows, phoneActs, productName, ptys, say, send, statuses, terminalWindows, ui, viewers } from './mainContext'
import { playChosenSound } from './notificationSound'
import { macMenuBar } from './macMenuBar'
import { openLocalPath, openUrl } from './outsideApp'
import { writePageStorageNow } from './pageStorage'
import { followNotification, noteAnswer } from './notificationDelivery'
import { askToQuit, confirmDiscardFileEdits, finishFileSaves, forgetQuitQuestion, leaveSessionsOnClose, noteSystemEnds, quitNow, quitState, writeAsSessionEnds } from './quit'
import { quitHeld } from './quitHold'
import { tellFromTray, type TrayWords } from './tray'
import { chatsShownChanged, dropViewer, readOnReturn, readTerminalWindow, readWorkbench } from './viewers'
import { withDot } from './windowMark'
import { keepWindowPlace, type KeptEntry, keptWindowsAway, windowGone, windowPlacesChanged } from './windowPlace'
import { timed } from '../shared/slowCalls'

/** Notifications shown lately, kept so they can be clicked (on screen or in the notification center). */
const shownNotifications = new Set<Notification>()
const KEPT_NOTIFICATIONS = 50

export function copyToClipboard(text: string): void {
  // A test run must not replace what the user has on the clipboard (text, an image, files).
  if (hiddenWindow) (globalThis as { oyakataTestClipboard?: string }).oyakataTestClipboard = text
  else clipboard.writeText(text)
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


/** What the ☰ menu and its shortcuts ask of the window they are in. Unknown actions are ignored. */
export function runMenuAction(action: unknown, w: BrowserWindow | null): void {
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
      void showAbout(w, productName, hiddenWindow, ui.language)
      return
    case 'logs':
      void openLocalPath(logsFolder())
      return
    case 'diagnostics':
      void saveDiagnosticBundle(w, { state: appState(), statusOf: (id) => statuses.get(id)?.status }, hiddenWindow, ui.language === 'ja')
      return
    case 'copyProblemReport':
      void agentVersionLines(appState()).then((agents) => copyToClipboard(problemReportDraft(aboutFacts(), agents)))
      return
    case 'reportProblem':
      void agentVersionLines(appState()).then((agents) => {
        const url = problemReportUrl(aboutFacts(), undefined, agents)
        if (url) void openUrl(url)
      })
      return
  }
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
  // The page the main process listens to (see ipcGuard.ts).
  const url = new URL(appPage)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  void win.loadURL(url.toString())
}

/** The number on the taskbar button (Windows), for each window as it opens (see badge:set). */
export const badge: { overlay: { image: Electron.NativeImage | null; description: string } | null } = { overlay: null }

/**
 * No menu bar (the top bar's app menu has what the app does), but on macOS, where the menu is at
 * the top of the screen, the usual minimum in the app's language and with the keys chosen for shortcuts. Made again when either changes.
 */
export function setMenuBar(choices = savedSettings().shortcutKeys): void {
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate(macMenuBar(ui.language, productName, openSettings, choices)) : null)
}

/**
 * Makes a window of the app, showing a workbench. One opened again (at the start, or after it was
 * folded) is where it was; a new one opens a little below and to the right of the window in front.
 */
export function createWindow(workbenchId?: string, again?: { place: WindowPlace; entry?: KeptEntry }, unseen = false): BrowserWindow {
  setMenuBar()
  const first = !leadWindow()
  // Test runs ignore saved window positions.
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
    // Automated tests: ask for a position far off screen, skip the taskbar and never
    // take focus. On macOS, index.ts also makes the window invisible before it is shown.
    // It is still shown (inactive), because a window that is never shown stops painting.
    // A Mac keeps a window within its screen otherwise, and the machines that run the tests have a low one.
    ...(hiddenWindow ? { enableLargerThanScreen: true, x: -32000, y: -32000, skipTaskbar: true, focusable: false, show: false } : unseen ? { show: false } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // Sandboxed: the preload uses only the electron module (see preload/index.ts), so nothing of Node reaches the page.
      sandbox: true,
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
  const overlay = badge.overlay
  if (overlay) timed('marking the taskbar icon', () => w.setOverlayIcon(overlay.image, overlay.description))
  // The page's maximize button (Linux) shows whether the window is maximized.
  const tellMaximized = () => !w.isDestroyed() && w.webContents.send('window:maximized', w.isMaximized())
  w.on('maximize', tellMaximized)
  w.on('unmaximize', tellMaximized)
  w.on('app-command', (event, command) => {
    if (command !== 'browser-backward' && command !== 'browser-forward') return
    event.preventDefault()
    // Where the pointer is, in the page's own pixels: over a web page the buttons are that page's.
    // Asked here, as the app's page hears nothing of a pointer that is over a web page.
    const pointer = screen.getCursorScreenPoint()
    const content = w.getContentBounds()
    const zoom = page.getZoomFactor()
    page.send('window:conversation-history', command === 'browser-backward' ? -1 : 1, { x: (pointer.x - content.x) / zoom, y: (pointer.y - content.y) / zoom })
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
    if (quitState.agreed || (!me.fileSaves && confirmDiscardFileEdits(w))) event.preventDefault()
  })
  // A crashed page, or one loading again, shows nothing (no chat, no session, no terminal)
  // until it says so again.
  const pageGone = () => {
    me.shown = new Set()
    me.chats = []
    me.owns = []
    // Not told of sessions to show until it asks again, loaded (see notify:pending).
    pagesUp.delete(me)
    for (const detached of terminalWindows.values()) {
      if (detached.opener === me.pageId && !detached.win.isDestroyed()) detached.win.destroy()
    }
    chatsShownChanged()
    dropViewer(me.pageId)
    unwatchChatsOf((key) => key.startsWith(`${me.pageId}\n`))
    acpUnwatchPage(String(me.pageId))
  }
  const clearFileEdits = () => {
    me.hasFileEdits = false
    finishFileSaves(me)
  }
  page.on('did-finish-load', clearFileEdits)
  page.on('render-process-gone', clearFileEdits)
  page.on('render-process-gone', pageGone)
  // Only the page itself loading again: a frame inside it (a figure the agent showed) loading is not.
  const pageLoadsAgain = (callback: () => void) => page.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) callback()
  })
  pageLoadsAgain(pageGone)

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
          // Match the opener's process (sandboxed, as it is). This window holds only its blank, same-origin document.
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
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
    const seenInWindow = () => readTerminalWindow(child, id)
    readOnReturn(child, seenInWindow)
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
    if (quitState.agreed) {
      // Closed while the app waits to quit, or as it quits: not before the files it saves are
      // written. What quitting waits for includes them; else it is quit again, to wait for them.
      if (!me.fileSaves || quitState.sessionEnds) return
      e.preventDefault()
      if (!quitHeld()) setImmediate(() => app.quit())
      return
    }
    if (openWindows().some((o) => o !== me)) {
      if (me.fileSaves) {
        e.preventDefault()
        if (!me.closeAfterFileSaves) {
          me.closeAfterFileSaves = true
          void me.fileSaves.done.then(() => {
            me.closeAfterFileSaves = false
            if (!w.isDestroyed() && !quitState.agreed) w.close()
          })
        }
      } else if (!me.puttingBack && goesBackWhenClosed(me.workbenchId, workbenchesNow())) {
        // A tab moved to this window goes back where it was; without its workbench, the window closes.
        e.preventDefault()
        me.puttingBack = true
        w.hide()
        page.send('window:put-back')
        setTimeout(() => !w.isDestroyed() && w.close(), PUT_BACK_MS)
      }
      return
    }
    e.preventDefault()
    if (closesToTray) closeToTray(w)
    else if (!leaveSessionsOnClose(() => !w.isDestroyed() && !quitState.agreed && w.close())) askToQuit()
  })
  // Asked about first, when it can still be called off.
  w.on('query-session-end', noteSystemEnds)
  // Windows is shutting down or signing out: it is not held up with a question.
  // (Set when it is certain: a shutdown can still be called off after it is asked about.)
  // The app is ended then without being told it quits (no before-quit): what is not written yet is written here.
  w.on('session-end', () => {
    writePageStorageNow(page)
    if (quitState.sessionEnds) return
    quitState.agreed = true
    quitState.sessionEnds = true
    writeAsSessionEnds()
  })
  page.on('render-process-gone', forgetQuitQuestion)
  pageLoadsAgain(forgetQuitQuestion)

  // In front again, what it shows is read.
  for (const event of ['focus', 'show', 'restore'] as const) w.on(event as 'focus', () => readWorkbench(me))
  readOnReturn(w, () => readWorkbench(me))

  w.on('closed', () => {
    appWindows.delete(me.pageId)
    if (tabDraggedFrom === me.pageId) tellTabDragged(me.pageId, null)
    finishFileSaves(me)
    // Opened again next time: the last one (folded, or closed where the app has no icon), and
    // every one when the app quits. One closed while others stay is not.
    windowGone(w, quitState.agreed || !openWindows().length)
    tellWorkbenchesShown()
    // What it showed is shown no more: Codex's prompts for its chats go back to their terminals.
    chatsShownChanged()
    dropViewer(me.pageId, true)
    unwatchChatsOf((key) => key.startsWith(`${me.pageId}\n`))
    acpUnwatchPage(String(me.pageId))
    // What a phone asked it to do and it did not take counts as not done; what it took and never
    // answered, as unsure (see WindowActs).
    phoneActs.pageGone(me.pageId)
  })
  return w
}

/**
 * The state as a window's page gets it: showing the window's workbench. A window that shows none
 * yet (the first, as the app starts) takes the one the state was left on.
 */
export function stateFor(w: AppWindow | undefined): unknown {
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
export function shownElsewhere(w: AppWindow | undefined): string[] {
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
    if (shown) w.ofTab = !!shown.from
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
export function showWorkbenchIn(w: AppWindow, workbenchId: string): void {
  w.workbenchId = workbenchId
  w.win.webContents.send('state:patched', { set: { activeWorkbenchId: workbenchId } }, w.applied)
}

/**
 * After a change, each window shows a workbench that is there and that no other window shows: one
 * whose workbench was taken away shows one no window shows, or closes when there is none (its
 * sessions run on).
 */
export function settleWindows(): void {
  const state = appState() as { workbenches?: unknown } | null
  const ids = Array.isArray(state?.workbenches) ? state.workbenches.flatMap((b) => (b && typeof b.id === 'string' ? [b.id as string] : [])) : []
  if (!ids.length) return
  const taken = new Set<string>()
  for (const w of openWindows()) {
    if (w.workbenchId && ids.includes(w.workbenchId) && !taken.has(w.workbenchId)) {
      taken.add(w.workbenchId)
      continue
    }
    // Its tab went back to the window it came from.
    if (w.ofTab && openWindows().length > 1) {
      setImmediate(() => !w.win.isDestroyed() && w.win.close())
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

/** The computer's notification for a session. Clicking it shows the window and the session. A test run keeps them in the app instead. */
export function showNotification(note: AttentionNote): void {
  // A chosen sound is made by the app, and the computer's notification says nothing then.
  const silent = playChosenSound()
  const sessionId = note.sessionId
  const title = note.title.slice(0, 200)
  const body = note.body.slice(0, 400)
  if (hiddenWindow) {
    const shown = globalThis as { oyakataTestNotifications?: unknown[] }
    shown.oyakataTestNotifications = [...(shown.oyakataTestNotifications ?? []), { sessionId, title, body }]
    noteAnswer(note.request === true)
    return
  }
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body, silent })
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
    if (folded) foldState.clicked = sessionId
    else (showing ?? leadWindow())?.webContents.send('notify:clicked', sessionId)
  })
  void followNotification(notification).then((answer) => noteAnswer(note.request === true && answer === 'failed'))
  timed('showing a notification', () => notification.show())
}

/**
 * A window closed to its icon is folded after this long: its page is let go (with the memory of
 * the page and of drawing it), and opening it again loads the page anew, as it was. Opened again
 * sooner, it is only shown. Tests give a shorter time (OYAKATA_FOLD_AFTER_MS).
 */
const FOLD_AFTER_MS = Number(process.env.OYAKATA_FOLD_AFTER_MS) > 0 ? Number(process.env.OYAKATA_FOLD_AFTER_MS) : 10 * 60_000
/** How long a page has to say what it keeps of its view, and whether a message waits in it, before it is asked again later. */
const FOLD_ASK_MS = 2000
/** What it keeps is let go when larger than this. */
const FOLDED_VIEW_MAX = 4 * 1024 * 1024
let foldTimer: ReturnType<typeof setTimeout> | null = null
/**
 * What the folded page kept of its view (where each chat was read), for the page that loads next
 * (`view`), and a notification clicked while the window was folded: its session, for the page that
 * loads (`clicked`).
 */
export const foldState: { view: unknown; clicked: string | null } = { view: null, clicked: null }

export function foldLater(): void {
  stopFolding()
  foldTimer = setTimeout(() => void fold(), FOLD_AFTER_MS)
}

export function stopFolding(): void {
  if (foldTimer) clearTimeout(foldTimer)
  foldTimer = null
}

/** Asks a window's page what it keeps of its view as it goes, and whether something in it is to stay (`stay`). */
export function askWhatIsKept(w: BrowserWindow): Promise<{ view: unknown; stay?: boolean }> {
  return new Promise((resolve) => {
    const done = (v: unknown, stay = false) => {
      clearTimeout(timer)
      ipcMain.removeListener('app:folded', onAnswer)
      resolve({ view: v, stay })
    }
    const onAnswer = (e: Electron.IpcMainEvent, v: unknown, stay: unknown) => e.sender === w.webContents && done(v ?? null, stay === true)
    // Slow to answer: what it keeps is not known, and is not let go.
    const timer = setTimeout(() => done(null, true), FOLD_ASK_MS)
    ipcMain.on('app:folded', onAnswer)
    if (w.webContents.isCrashed()) done(null)
    else w.webContents.send('app:fold')
  })
}

/** Keeps a page's view for the page that loads next. */
export function keepView(view: unknown): void {
  try {
    foldState.view = view !== null && JSON.stringify(view).length <= FOLDED_VIEW_MAX ? view : null
  } catch {
    foldState.view = null
  }
}

/** The closed window's page is let go, once it has said what it keeps of its view. */
async function fold(): Promise<void> {
  foldTimer = null
  // Only the last window is closed to the icon (others close); it is folded when it is the only one.
  const open = openWindows()
  const w = open.length === 1 ? open[0]!.win : null
  if (!w || w.isVisible() || quitState.asked || terminalWindows.size) return
  const { view, stay } = await askWhatIsKept(w)
  // Opened again meanwhile (or another window), or quitting: not folded.
  if (leadWindow() !== w || openWindows().length !== 1 || w.isVisible() || quitState.asked || terminalWindows.size) return
  if (open[0]?.hasFileEdits || open[0]?.fileSaves) return
  // A message it keeps for an agent would go with it, as would a file it has come from another machine, or the
  // browser tab an agent is working in: asked again later.
  if (stay || farDownloadsGoing() || agentInBrowser()) return foldLater()
  keepView(view)
  w.destroy()
}

/**
 * Brings a window back (the leading one unless named): from the notification area, a
 * notification, or the app started again.
 */
export function showWindow(which?: BrowserWindow): void {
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

function workbenchesNow(): readonly Workbench[] {
  const workbenches = (appState() as AppState | null)?.workbenches
  return Array.isArray(workbenches) ? workbenches : []
}

type Point = { x: number; y: number }

const wantedWindows = new Map<string, Point | undefined>()
export function openWantedWindows(): void {
  for (const [id, at] of wantedWindows) {
    if (!workbenchesNow().some((b) => b.id === id)) continue
    wantedWindows.delete(id)
    openWorkbenchWindow(id, at)
  }
}

/** The page whose tab is dragged: should its window close meanwhile, the others are told it ended. */
let tabDraggedFrom: number | null = null
export function tellTabDragged(from: number, tab: { sessionId: string; workbenchId: string } | null): void {
  tabDraggedFrom = tab ? from : null
  for (const w of openWindows()) if (w.pageId !== from) w.win.webContents.send('tab:dragged', tab)
}

/** How long the page of a window that closes has to put its tab back. */
const PUT_BACK_MS = 2000

/**
 * Where the pointer is, when no window of the app is there. Asked of the system, as the page's own
 * coordinates are off between screens of different scales. Where the system does not say (Wayland),
 * it is last known over a window, so a tab let go outside just stays.
 */
export function pointerOutside(): Point | null {
  // A test run never looks at the real pointer.
  const at = hiddenWindow ? (globalThis as { oyakataTestPointer?: Point }).oyakataTestPointer : screen.getCursorScreenPoint()
  const shown = [...openWindows().map((w) => w.win), ...[...terminalWindows.values()].map((t) => t.win)].filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
  return at && outsideWindows(at, shown.map((w) => w.getBounds())) ? at : null
}

/** A workbench in a window of its own: the window showing it already comes to the front, or a new one opens (about `at`, if given). */
export function openWorkbenchWindow(workbenchId: string, at?: Point): void {
  // Made by a change that is still on its way here: opened as it comes (see openWantedWindows).
  if (!workbenchesNow().some((b) => b.id === workbenchId)) return void wantedWindows.set(workbenchId, at)
  const showing = openWindows().find((w) => w.workbenchId === workbenchId)
  if (showing) return showWindow(showing.win)
  const size = at && (BrowserWindow.getFocusedWindow() ?? leadWindow())?.getNormalBounds()
  createWindow(workbenchId, at && size ? { place: placeForDrop(at, size, screen.getAllDisplays().map((d) => d.workArea)) } : undefined)
}

/** The words of the icon and its first note, in the app's language. */
export function trayWords(): TrayWords {
  return say({ open: 'Open', quit: 'Quit completely' }, { open: '開く', quit: '完全に終了' })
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
  tellFromTray(
    say(productName, 'Oyakata'),
    process.platform === 'darwin'
      ? say(`${productName} keeps running in the menu bar. To stop it, click its icon → Quit completely.`, 'Oyakata はメニューバーで動き続けています。止めるときはアイコン → 完全に終了')
      : say(`${productName} keeps running at the bottom right. To stop it, right-click its icon → Quit completely.`, 'Oyakata は右下で動き続けています。止めるときは右クリック → 完全に終了'),
  )
  try {
    writeFileSync(trayToldFile(), '')
  } catch {
    // Not kept: it is said again next time.
  }
}

/** The windows whose page has the state, and is told of sessions to show (see notify:pending). */
export const pagesUp = new WeakSet<AppWindow>()

/** For a window whose page is still loading: the session to show once it is up. */
export const showOnLoad = new WeakMap<AppWindow, string>()

/** Windows whose page is still loading, to open the settings once it is up. */
export const settingsOnLoad = new WeakSet<AppWindow>()

/** Opens the settings from the menu at the top of the screen on macOS, where no window may be open. */
function openSettings(): void {
  const focused = BrowserWindow.getFocusedWindow()
  showWindow(openWindows().find((w) => w.win === focused)?.win)
  const w = openWindows().find((o) => o.win === focused) ?? openWindows()[0]
  if (!w) return
  if (pagesUp.has(w)) w.win.webContents.send('settings:open')
  else settingsOnLoad.add(w)
}

/** Has a window's page show a session: at once when it is up, else as soon as it is. */
export function showSessionWhenUp(w: AppWindow, sessionId: string): void {
  if (pagesUp.has(w)) w.win.webContents.send('notify:clicked', sessionId)
  else showOnLoad.set(w, sessionId)
}
