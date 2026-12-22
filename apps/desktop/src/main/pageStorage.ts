// What a page keeps in its storage (localStorage: half-written messages, view preferences). Chromium
// writes it to disk now and then, at worst a minute or more after the change, and in full only when
// the app quits in order: a crash, a power cut or Windows shutting down lost what was typed since.
// Written here soon after each change instead.

import { ipcMain, WebContentsView, type Session, type WebContents } from 'electron'
import { join } from 'node:path'

/** How long a change waits to be written, so a burst of typing is written once a second. */
const WRITE_AFTER_MS = 1000
const waiting = new Map<Session, ReturnType<typeof setTimeout>>()

/** Writes what the page keeps now. */
export function writePageStorageNow(page: WebContents): void {
  clearTimeout(waiting.get(page.session))
  waiting.delete(page.session)
  page.session.flushStorageData()
}

// An empty document in the previous origin, without the app's preload or scripts. Only the
// desktop page's keys travel to the new origin. Leave the originals for an earlier version.
async function previousStorage(): Promise<[string, string][]> {
  const { webContents } = new WebContentsView({ webPreferences: { sandbox: true } })
  try {
    await webContents.loadFile(join(__dirname, '../renderer/previous.html'))
    return await webContents.executeJavaScript(`
      Object.keys(localStorage).filter(key => key.startsWith('oyakata.'))
        .map(key => [key, localStorage.getItem(key)])
    `)
  } finally {
    webContents.close()
  }
}

export function registerPageStorage(): void {
  // Several workbenches can open together after the update. Share the read, not a copy
  // kept in memory for the rest of the run.
  let reading: Promise<[string, string][]> | undefined
  ipcMain.handle('page-storage:previous', () => {
    if (process.env.ELECTRON_RENDERER_URL) return []
    return reading ??= previousStorage().finally(() => { reading = undefined })
  })
  ipcMain.on('page-storage:changed', ({ sender: { session } }) => {
    if (waiting.has(session)) return
    waiting.set(session, setTimeout(() => {
      waiting.delete(session)
      session.flushStorageData()
    }, WRITE_AFTER_MS))
  })
}
