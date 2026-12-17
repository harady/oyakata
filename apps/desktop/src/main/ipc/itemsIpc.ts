import type { IpcMain } from 'electron'
import { itemAnswerMessage, parseItemAnswer } from '@oyakata/core'
import { allItems, changeKeptItem } from '../items'

/**
 * Items (see items.ts) for the window: the list, and the person's answers. An answer is kept on
 * the item first; the window then gives it to the session that asked, as the person's words, and
 * says whether that went (`items:answer-sent`), which goes in the item's log.
 */
export function registerItemsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('items:list', () => allItems())
  ipcMain.handle('items:answer', (_e, n: unknown, answer: unknown) => {
    const given = parseItemAnswer(answer)
    const item = typeof n === 'number' ? allItems().find((i) => i.n === n) : undefined
    const ask = item?.ask
    if (!item || !ask || !given) return { ok: false, error: 'This question was answered or taken back already.' }
    const result = changeKeptItem(item.n, { kind: 'answer', ...given }, 'person')
    if (!result.ok) return { ok: false, error: 'This question was answered or taken back already.' }
    const text = result.item.answer!.text
    return { ok: true, sessionId: ask.by, message: itemAnswerMessage(item, ask.question, text) }
  })
  ipcMain.on('items:answer-sent', (_e, n: unknown, sent: unknown) => {
    if (typeof n !== 'number') return
    changeKeptItem(n, { kind: 'note', text: sent === true ? 'The answer was sent to the session that asked' : 'The answer could not be sent to the session that asked; it is kept here' }, 'person')
  })
}
