import type { IpcMain } from 'electron'
import { suggestionTakenUp, tellBot } from '../botWakes'
import { listBots } from '../bots'
import { allItems, answerKeptItem, changeSavedItem, itemAnswerSent, itemSessionsWorking, seeKeptItem } from '../items'

/**
 * Items (see items.ts) for the window: the list, and the person's answers. An answer is kept on
 * the item first; the window then gives it to the session that asked, as the person's words, and
 * says whether that went (`items:answer-sent`), which goes in the item's log. An item done for the
 * person is shown until they have seen it (`items:seen`). A suggestion from a bot looking around
 * is taken up (`items:take`: its bot is given it, as what comes in for it) or dismissed. A session
 * the person starts from an item is linked to it (`items:link-session`).
 */
export function registerItemsIpc(ipcMain: IpcMain): void {
  ipcMain.handle('items:list', () => allItems())
  ipcMain.handle('items:answer', (_e, n: unknown, answer: unknown, askedAt: unknown) => answerKeptItem(n, answer, askedAt))
  ipcMain.on('items:answer-sent', (_e, n: unknown, sent: unknown) => {
    if (typeof n === 'number') itemAnswerSent(n, sent === true)
  })
  ipcMain.on('items:seen', (_e, n: unknown, closedAt: unknown) => seeKeptItem(n, closedAt))
  ipcMain.handle('items:take', (_e, n: unknown) => takeSuggestion(n))
  ipcMain.handle('items:assign', (_e, n: unknown, to: unknown, anyway: unknown) => assignItem(n, to, anyway === true))
  ipcMain.handle('items:link-session', (_e, n: unknown, sessionId: unknown) => {
    if (typeof n !== 'number' || typeof sessionId !== 'string' || !sessionId) return { ok: false, error: 'There is no such item.' }
    const result = changeSavedItem(n, { kind: 'link', sessions: [sessionId], urls: [] }, 'person')
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  })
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

/**
 * The person moves an item to the bot `to`, or to themselves ('person'). While whoever had it is at
 * work, that is said first (`busy`, their name) and nothing changes until asked for `anyway`. A bot
 * that had it is told to leave it; the one it goes to is woken for it, within its limits.
 */
function assignItem(n: unknown, to: unknown, anyway: boolean): { ok: true } | { ok: false; error: string; busy?: string } {
  const item = allItems().find((i) => i.n === n)
  if (!item) return { ok: false, error: 'There is no such item.' }
  const bot = listBots().find((b) => b.id === to)
  if (to !== 'person' && !bot) return { ok: false, error: 'Its bot is gone.' }
  const owner = item.owner
  const was = owner !== 'person' && 'bot' in owner ? listBots().find((b) => b.id === owner.bot) : undefined
  const at = was ? [was.homeSessionId, was.workSessionId] : owner !== 'person' && 'session' in owner ? [owner.session] : []
  if (!anyway && itemSessionsWorking(at.filter((id): id is string => !!id))) return { ok: false, error: 'It is at work.', busy: was?.name ?? '' }
  const name = bot?.name ?? 'the person'
  const result = changeSavedItem(item.n, { kind: 'assign', to: bot ? { bot: bot.id } : 'person', name, ...(bot?.homeSessionId ? { askTo: bot.homeSessionId } : {}) }, 'person')
  if (!result.ok) return { ok: false, error: result.error }
  if (was) tellBot(was.id, { kind: 'item', item: item.n, text: `The person moved item ${item.n} "${item.title}" to ${name}. It is not yours any more: stop working on it.` })
  if (bot) suggestionTakenUp()
  return { ok: true }
}
