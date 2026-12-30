// A window whose page is never drawn is made anew. Now and then a window opens empty: its page is loaded
// and works, but is given no frame (seen with Electron 45 on Windows). Waiting,
// another size, hiding and showing it, loading its page again and starting the GPU process again did not
// bring one back; another window is drawn at once. So it goes the way a folded one does (see windowManager.ts):
// its page says what it keeps of its view, and a new window opens in its place. The sessions run on.
//
// The page tells of it (see renderer/src/firstFrame.ts), again every few seconds until its first frame, and
// never after it. On a computer just started the first frame can take as long with nothing wrong: then no
// other window is drawn either, so one is tried first.

import { BrowserWindow, type IpcMain, powerMonitor } from 'electron'
import { agentInBrowser } from './agentBrowser'
import { farDownloadsGoing } from './farDownload'
import { type AppWindow, hiddenWindow, phoneActs, starting, terminalWindows, windowOf } from './mainContext'
import { scheduledDone } from './pageActs'
import { quitState } from './quit'
import { askWhatIsKept, createWindow, keepView } from './windowManager'
import { placeOf } from './windowPlace'

/** Something goes through the page, or waits in it, that would go with it. */
const busy = (w: AppWindow): boolean =>
  !!w.hasFileEdits || !!w.fileSaves || !!terminalWindows.size || !!phoneActs.size || !!scheduledDone.size || !!starting.size || farDownloadsGoing() || agentInBrowser()

/**
 * Whether the window can be made anew now. Only the one in front: a new one comes to the front, which
 * must not happen while the person types in another program. (A test run's never is in front.)
 */
const itsTurn = ({ win }: AppWindow): boolean =>
  !win.isDestroyed() && !quitState.asked && !quitState.agreed
  && (hiddenWindow || (win.isVisible() && !win.isMinimized() && win.isFocused() && powerMonitor.getSystemIdleState(60) !== 'locked'))

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** How long another window has to be drawn. It takes about a tenth of a second where drawing works. */
const ANOTHER_MS = 3000
/** How long the window then still has: what held up every window may just have ended. */
const AFTER_ANOTHER_MS = 1000

/** Whether another window is drawn: one with next to nothing in it, never shown. */
async function anotherIsDrawn(): Promise<boolean> {
  const other = new BrowserWindow({ width: 100, height: 100, show: false, skipTaskbar: true, focusable: false, webPreferences: { sandbox: true } })
  try {
    const drawn = new Promise<boolean>((done) => other.once('ready-to-show', () => done(true)))
    other.loadURL('data:text/html,<p>.</p>').catch(() => {})
    return await Promise.race([drawn, wait(ANOTHER_MS).then(() => false)])
  } finally {
    other.destroy()
  }
}

const asked = new WeakSet<AppWindow>()

async function makeAnew(w: AppWindow): Promise<void> {
  if (w.madeAnew || asked.has(w) || !itsTurn(w) || busy(w)) return
  asked.add(w)
  try {
    if (!await anotherIsDrawn()) return
    await wait(AFTER_ANOTHER_MS)
    if (!w.notDrawn || !itsTurn(w) || busy(w)) return
    const { view, stay } = await askWhatIsKept(w.win)
    if (!stay && w.notDrawn && itsTurn(w) && !busy(w)) replace(w, view)
  } finally {
    asked.delete(w)
  }
}

/** Opens a window in the place of this one, with its workbench and what its page kept of its view. */
function replace(w: AppWindow, view: unknown): void {
  console.warn('A window that was never drawn is made anew')
  keepView(view)
  const place = placeOf(w.win)
  const workbench = w.workbenchId
  // The new one shows its workbench, which only one window can.
  w.workbenchId = null
  const made = windowOf(createWindow(workbench ?? undefined, { place }).webContents)
  if (made) made.madeAnew = true
  w.win.destroy()
}

export function registerNotDrawn(ipcMain: IpcMain): void {
  ipcMain.on('page:drawn', ({ sender }, drawn: unknown) => {
    const w = windowOf(sender)
    if (!w) return
    if (drawn === true) {
      w.notDrawn = false
      return
    }
    // Once only: it is not made anew over and over.
    if (w.madeAnew && !w.notDrawn) console.warn('The window made anew was not drawn either')
    w.notDrawn = true
    void makeAnew(w)
  })
}
