// The app's icon in the notification area (Windows) or the menu bar (macOS). Closing the
// window leaves the app running there: the sessions go on, and so do the notifications and
// keeping the computer awake. A click opens the window; its menu opens it or quits completely.
import { app, Menu, nativeImage, Notification, Tray, type NativeImage } from 'electron'
import { dirname, join } from 'node:path'

export interface TrayWords {
  open: string
  quit: string
}

interface TrayActions {
  /** The name the icon shows when pointed at. */
  title: string
  open: () => void
  quit: () => void
}

/** What a test run sees in place of the icon, which it never puts on the screen. */
interface TestTray {
  open: () => void
  quit: () => void
  words: TrayWords
  told: { title: string; content: string }[]
}

// Kept, or the icon may be collected and leave the notification area.
let tray: Tray | null = null
let actions: TrayActions | null = null
let words: TrayWords = { open: 'Open', quit: 'Quit completely' }
let test: TestTray | null = null

/** The app's own icon, the one its taskbar button and shortcut show. */
async function appIcon(): Promise<NativeImage> {
  // macOS: the menu bar's own shape, in black, which the system draws in the bar's color.
  if (process.platform === 'darwin') {
    const shape = nativeImage.createFromPath(join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'), 'trayTemplate.png'))
    if (!shape.isEmpty()) {
      shape.setTemplateImage(true)
      return shape
    }
  }
  // macOS: the app bundle, rather than the program inside it, carries the icon.
  const path = process.platform === 'darwin' ? join(dirname(process.execPath), '..', '..') : process.execPath
  const icon = await app.getFileIcon(path, { size: process.platform === 'darwin' ? 'small' : 'normal' })
  return process.platform === 'darwin' ? icon.resize({ width: 18, height: 18 }) : icon
}

function menu(): Menu {
  return Menu.buildFromTemplate([
    { label: words.open, click: () => actions?.open() },
    { type: 'separator' },
    { label: words.quit, click: () => actions?.quit() },
  ])
}

/** Puts the icon in place. A test run keeps it off the screen (see `testTray`). */
export async function startTray(next: TrayActions, testRun: boolean): Promise<void> {
  actions = next
  if (testRun) {
    test = { open: next.open, quit: next.quit, words, told: [] }
    ;(globalThis as { oyakataTestTray?: TestTray }).oyakataTestTray = test
    return
  }
  const icon = await appIcon().catch(() => null)
  // Quitting may have begun while the icon was read.
  if (!actions || !icon || icon.isEmpty()) return
  tray = new Tray(icon)
  tray.setToolTip(next.title)
  tray.setContextMenu(menu())
  // Windows: a click opens the window, the menu is on the right button. macOS opens the menu on a click.
  if (process.platform === 'win32') tray.on('click', () => actions?.open())
}

/** The menu's words, in the app's language. */
export function setTrayWords(next: TrayWords): void {
  words = next
  if (test) test.words = next
  if (tray && !tray.isDestroyed()) tray.setContextMenu(menu())
}

/** A word from the icon: a balloon by it (Windows), or a notification. */
export function tellFromTray(title: string, content: string): void {
  if (test) {
    test.told.push({ title, content })
    return
  }
  if (!tray || tray.isDestroyed()) return
  if (process.platform === 'win32') tray.displayBalloon({ title, content, respectQuietTime: true })
  else if (Notification.isSupported()) new Notification({ title, body: content }).show()
}

export function stopTray(): void {
  actions = null
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
}
