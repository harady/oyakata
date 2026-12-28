// What tells the person of a session: notifications, sounds, unread marks and the number on the app's icon.
import { app, type IpcMain, nativeImage } from 'electron'
import { clearUnread, notePrompt, replyRead, replyShown, setUnread } from '../attention'
import { hiddenWindow, openWindows, send, windowOf } from '../mainContext'
import { readWorkbench, setTurnShown } from '../viewers'
import { badge, foldState, pagesUp, settingsOnLoad, showNotification, showOnLoad } from '../windowManager'
import { playChosenSound, playSound } from '../notificationSound'
import { notificationHealth, onRequestMissed, openNotificationSettings, requestMissed, sendTestNotification } from '../notificationDelivery'
import { timed } from '../../shared/slowCalls'

export function registerNoticesIpc(ipcMain: IpcMain): void {
  // What the page shows (the sessions in its panes): those the person can see are read.
  ipcMain.on('attention:shown', (e, ids: unknown) => {
    const w = windowOf(e.sender)
    if (!w || !Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return
    w.shown = new Set(ids.slice(0, 256))
    readWorkbench(w)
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
      const shown = badge.overlay
      for (const w of openWindows()) timed('marking the taskbar icon', () => w.win.setOverlayIcon(shown.image, shown.description))
    } else app.setBadgeCount(n)
  })
}
