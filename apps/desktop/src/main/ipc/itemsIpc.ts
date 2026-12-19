import type { IpcMain } from 'electron'
import { suggestionTakenUp } from '../botWakes'
import { listBots } from '../bots'
import { allItems, answerKeptItem, changeSavedItem, itemAnswerSent, seeKeptItem } from '../items'

/**
 * Items (see items.ts) for the window: the list, and the person's answers. An answer is kept on
 * the item first; the window then gives it to the session that asked, as the person's words, and
 * says whether that went (`items:answer-sent`), which goes in the item's log. An item done for the
 * person is shown until they have seen it (`items:seen`). A suggestion from a bot looking around
 * is taken up (`items:take`: its bot is given it, as what comes in for it) or dismissed.
 */
export function registerItemsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('items:list', () => allItems())
  ipcMain.handle('items:answer', (_e, n: unknown, answer: unknown, askedAt: unknown) => answerKeptItem(n, answer, askedAt))
  ipcMain.on('items:answer-sent', (_e, n: unknown, sent: unknown) => {
    if (typeof n === 'number') itemAnswerSent(n, sent === true)
  })
  ipcMain.on('items:seen', (_e, n: unknown, closedAt: unknown) => seeKeptItem(n, closedAt))
  ipcMain.handle('items:take', (_e, n: unknown) => takeSuggestion(n))
  ipcMain.handle('items:dismiss', (_e, n: unknown) => {
    const item = allItems().find((i) => i.n === n)
    if (!item?.suggested) return { ok: false, error: 'It is no longer a suggestion.' }
    const result = changeSavedItem(item.n, { kind: 'cancel', reason: 'Dismissed' }, 'person')
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  })
}

/** The person takes up a suggestion: it is its bot's to do, and the bot is given it. */
function takeSuggestion(n: unknown): { ok: true } | { ok: false; error: string } {
  const item = allItems().find((i) => i.n === n)
  if (!item?.suggested) return { ok: false, error: 'It is no longer a suggestion.' }
  const bot = item.owner !== 'person' && 'bot' in item.owner ? listBots().find((b) => b.id === (item.owner as { bot: string }).bot) : undefined
  if (!bot) return { ok: false, error: 'Its bot is gone.' }
  const result = changeSavedItem(item.n, { kind: 'take' }, 'person')
  if (!result.ok) return { ok: false, error: result.error }
  suggestionTakenUp()
  return { ok: true }
}
