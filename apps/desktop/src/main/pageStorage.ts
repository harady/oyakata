// What a page keeps in its storage (localStorage: half-written messages, view preferences). Chromium
// writes it to disk now and then, at worst a minute or more after the change, and in full only when
// the app quits in order: a crash, a power cut or Windows shutting down lost what was typed since.
// Written here soon after each change instead.

import { app, ipcMain, WebContentsView, type Session, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** How long a change waits to be written, so a burst of typing is written once a second. */
const WRITE_AFTER_MS = 1000
/** How long the first-run read of the previous page's storage may take before the app starts without it. */
const READ_TIMEOUT_MS = 5000
const waiting = new Map<Session, ReturnType<typeof setTimeout>>()

/** Whether a page of an earlier start may have kept something in this data folder. */
let keptBefore = true

/**
 * Looks for storage left by an earlier start. In a new data folder there is nothing to bring across,
 * and the window need not wait for a hidden page that would find nothing. Called once the data folder
 * is set and before the app is ready: Chromium makes the folder as soon as its session is used.
 */
export function lookForPageStorage(): void {
  keptBefore = existsSync(join(app.getPath('userData'), 'Local Storage'))
}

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
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // A page that never finishes must not leave the window empty. On timeout the caller
    // treats it like any failed copy and starts the app; the next start tries again.
    return await Promise.race([
      (async () => {
        await webContents.loadFile(join(__dirname, '../renderer/previous.html'))
        return await webContents.executeJavaScript(`
          Object.keys(localStorage).filter(key => key.startsWith('oyakata.') || key.startsWith('oyakata:'))
            .map(key => [key, localStorage.getItem(key)])
        `)
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Reading the previous page storage timed out')), READ_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
    webContents.close()
  }
}

export function registerPageStorage(): void {
  // Several workbenches can open together after the update. Share the read, not a copy
  // kept in memory for the rest of the run.
  let reading: Promise<[string, string][]> | undefined
  ipcMain.handle('page-storage:previous', () => {
    if (process.env.ELECTRON_RENDERER_URL || !keptBefore) return []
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
