// What a page keeps in its storage (localStorage: half-written messages, view preferences). Chromium
// writes it to disk now and then, at worst a minute or more after the change, and in full only when
// the app quits in order: a crash, a power cut or Windows shutting down lost what was typed since.
// Written here soon after each change instead.

import { ipcMain, type Session, type WebContents } from 'electron'

/** How long a change waits to be written, so a burst of typing is written once a second. */
const WRITE_AFTER_MS = 1000
const waiting = new Map<Session, ReturnType<typeof setTimeout>>()

/** Writes what the page keeps now. */
export function writePageStorageNow(page: WebContents): void {
  clearTimeout(waiting.get(page.session))
  waiting.delete(page.session)
  page.session.flushStorageData()
}

export function registerPageStorage(): void {
  ipcMain.on('page-storage:changed', ({ sender: { session } }) => {
    if (waiting.has(session)) return
    waiting.set(session, setTimeout(() => {
      waiting.delete(session)
      session.flushStorageData()
    }, WRITE_AFTER_MS))
  })
}
