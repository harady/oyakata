// The app's windows as their pages ask of them: workbenches in windows of their own, the theme, the menu and its keys.
import { BrowserWindow, type IpcMain, nativeTheme } from 'electron'
import { validShortcutKeyChoices } from '@oyakata/core'
import { openWindows, ui, windowOf } from '../mainContext'
import { registerNotDrawn } from '../notDrawn'
import { setTrayWords } from '../tray'
import { foldState, openWorkbenchWindow, pointerOutside, runMenuAction, setMenuBar, shownElsewhere, showWindow, tellTabDragged, trayWords } from '../windowManager'

export function registerWindowIpc(ipcMain: IpcMain): void {
  registerNotDrawn(ipcMain)
  // Linux: the page draws the window's buttons (see createWindow); they press the ☰ menu's actions.
  ipcMain.handle('window:maximized', (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)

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
  // What a folded page kept of its view, for the page that loads next (once).
  ipcMain.handle('app:folded-view', () => {
    const view = foldState.view
    foldState.view = null
    return view
  })
}
