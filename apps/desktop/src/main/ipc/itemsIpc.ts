import type { IpcMain } from 'electron'
import { allItems, answerKeptItem, itemAnswerSent } from '../items'

/**
 * Items (see items.ts) for the window: the list, and the person's answers. An answer is kept on
 * the item first; the window then gives it to the session that asked, as the person's words, and
 * says whether that went (`items:answer-sent`), which goes in the item's log.
 */
export function registerItemsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('items:list', () => allItems())
  ipcMain.handle('items:answer', (_e, n: unknown, answer: unknown, askedAt: unknown) => answerKeptItem(n, answer, askedAt))
  ipcMain.on('items:answer-sent', (_e, n: unknown, sent: unknown) => {
    if (typeof n === 'number') itemAnswerSent(n, sent === true)
  })
}
