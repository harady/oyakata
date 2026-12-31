import { webContents, type IpcMain } from 'electron'
import { itemOffered, joinItemsMerged, mobileItemsMerged, parseItemsMerged, parseState, type ItemChange, type ItemMergedFound, type MobileItemAct, type MobileItemActed, type MobileItemMerged } from '@oyakata/core'
import { appState } from '../appState'
import { suggestionTakenUp, tellBot } from '../botWakes'
import { listBots } from '../bots'
import { mobileChanged } from '../mobile'
import { allItems, answerKeptItem, changeSavedItem, itemAnswerSent, itemSessionsWorking, seeKeptItem } from '../items'

/**
 * Items (see items.ts) for the window: the list, and the person's answers. An answer is kept on
 * the item first; the window then gives it to the session that asked, as the person's words, and
 * says whether that went (`items:answer-sent`), which goes in the item's log. An item done for the
 * person is shown until they have seen it (`items:seen`). A suggestion from a bot looking around
 * is taken up (`items:take`: its bot is given it, as what comes in for it) or dismissed. A session
 * the person starts from an item is linked to it, and has it when nobody else does
 * (`items:link-session`). The person also adds items (`items:add`), says which one an item comes
 * after (`items:after`), leaves one whose turn came for later (`items:later`), marks one done
 * (`items:done`), cancels one (`items:cancel`) or opens a closed one again (`items:reopen`), or says that its merged pull requests do not make it so (`items:not-done-by`).
 * The window says which items it asks so of (`items:merged-found`), for the phones to ask too.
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
    const shell = parseState(appState())?.sessions.find((s) => s.id === sessionId)?.vendor === 'shell'
    const result = changeSavedItem(n, { kind: 'start', session: sessionId, ownerGone: ownerGone(n), shell }, 'person')
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  })
  ipcMain.handle('items:add', (_e, title: unknown, goal: unknown, after: unknown) => {
    if (typeof title !== 'string' || typeof goal !== 'string' || (after !== null && typeof after !== 'number')) return { ok: false, error: NOT_SAVED }
    const result = changeSavedItem(0, { kind: 'add', title, goal, ...(after !== null ? { after } : {}) }, 'person')
    return result.ok ? { ok: true, n: result.item.n } : refused(result.error)
  })
  ipcMain.handle('items:edit', (_e, n: unknown, title: unknown, goal: unknown) => {
    if (typeof n !== 'number' || (title !== undefined && typeof title !== 'string') || (goal !== undefined && typeof goal !== 'string')) return { ok: false, error: NOT_SAVED }
    const result = changeSavedItem(n, { kind: 'edit', title, goal }, 'person')
    return result.ok ? { ok: true } : refused(result.error)
  })
  ipcMain.handle('items:after', (_e, n: unknown, after: unknown) => {
    if (typeof n !== 'number' || (after !== null && typeof after !== 'number')) return { ok: false, error: NOT_SAVED }
    const result = changeSavedItem(n, { kind: 'after', after }, 'person')
    return result.ok ? { ok: true } : refused(result.error)
  })
  ipcMain.handle('items:later', (_e, n: unknown) => {
    if (typeof n !== 'number') return { ok: false, error: NOT_SAVED }
    const result = changeSavedItem(n, { kind: 'later' }, 'person')
    return result.ok ? { ok: true } : refused(result.error)
  })
  ipcMain.handle('items:not-done-by', (_e, n: unknown, urls: unknown) => {
    if (typeof n !== 'number' || !Array.isArray(urls) || !urls.every((u) => typeof u === 'string' && u.length <= 2000)) return { ok: false, error: NOT_SAVED }
    const result = changeSavedItem(n, { kind: 'not-done-by', urls }, 'person')
    return result.ok ? { ok: true } : refused(result.error)
  })
  ipcMain.on('items:merged-found', ({ sender }, raw: unknown) => {
    const found = parseItemsMerged(raw)
    if (!found) return
    // What a window now closed found stays until another tells: with none open, the phones still ask.
    for (const id of mergedFound.keys()) if (!webContents.fromId(id)) mergedFound.delete(id)
    mergedFound.set(sender.id, found)
    mobileChanged()
  })
  ipcMain.handle('items:done', (_e, n: unknown, anyway: unknown) => closeItem(n, { kind: 'done', anyway: anyway === true }, anyway === true))
  ipcMain.handle('items:cancel', (_e, n: unknown, anyway: unknown) => closeItem(n, { kind: 'cancel', reason: 'the person canceled it' }, anyway === true))
  ipcMain.handle('items:reopen', (_e, n: unknown) => reopenItem(n))
  ipcMain.handle('items:dismiss', (_e, n: unknown) => {
    const item = allItems().find((i) => i.n === n)
    if (!item?.suggested) return { ok: false, error: 'It is no longer a suggestion.' }
    const result = changeSavedItem(item.n, { kind: 'cancel', reason: 'Dismissed' }, 'person')
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  })
}

const NOT_SAVED = 'It could not be saved.'
const CHANGED = 'The items changed meanwhile. Look again and retry.'

/** What each window last found of the items' merged pull requests, by its page: they read them, not the main process. */
const mergedFound = new Map<number, ItemMergedFound[]>()
/** The items whose question still stands, of what the windows found. */
const mergedAsked = (): MobileItemMerged[] => mobileItemsMerged(allItems(), joinItemsMerged(mergedFound.values()))

/** The items asked whether they are done, for the phones: not while a session of one is at work, as in the window. */
export function itemsMergedNow(): MobileItemMerged[] {
  return mergedAsked().filter(({ n }) => !itemSessionsWorking(allItems().find((i) => i.n === n)!.links.sessions))
}

/** The person's answer on a phone, to a question that still stands: answered already (there or here), nothing changes. */
export function itemActFromPhone(act: MobileItemAct): MobileItemActed {
  if (act.act === 'later') {
    if (!itemOffered(allItems(), act.n)) return { ok: false, error: CHANGED }
    const left = changeSavedItem(act.n, { kind: 'later' }, 'person')
    return left.ok ? { ok: true } : refused(left.error)
  }
  if (!mergedAsked().some((m) => m.n === act.n)) return { ok: false, error: CHANGED }
  if (act.act === 'done') {
    const done = closeItem(act.n, { kind: 'done', anyway: act.anyway === true }, act.anyway === true)
    if (!done.ok) return done
  }
  // Once it is done the question is answered: opened again later, the item is not asked about for the same ones.
  const said = changeSavedItem(act.n, { kind: 'not-done-by', urls: act.urls }, 'person')
  return said.ok ? { ok: true } : refused(said.error)
}

/** Why the person's change was not made: the window offers only what can be, so the items changed since it was drawn. */
function refused(error: string): { ok: false; error: string } {
  if (error === NOT_SAVED) return { ok: false, error }
  console.warn('Oyakata did not change an item:', error)
  return { ok: false, error: CHANGED }
}

/** Whether item n is a session's, or a bot's, that is not there any more. */
export function ownerGone(n: number): boolean {
  const owner = allItems().find((i) => i.n === n)?.owner
  if (!owner || owner === 'person') return false
  if ('bot' in owner) return !listBots().some((b) => b.id === owner.bot)
  const state = parseState(appState())
  return !!state && !state.sessions.some((s) => s.id === owner.session)
}

/**
 * The person marks an item done, or cancels it. While a session it links to is at work, that is said first (`busy`)
 * and nothing changes until asked for `anyway`. The bot that had it is told, to work on it no more.
 */
function closeItem(n: unknown, change: ItemChange, anyway: boolean): { ok: true } | { ok: false; error: string; busy?: true } {
  const item = allItems().find((i) => i.n === n)
  if (!item) return { ok: false, error: 'There is no such item.' }
  if (!anyway && itemSessionsWorking(item.links.sessions)) return { ok: false, error: 'It is at work.', busy: true }
  const result = changeSavedItem(item.n, change, 'person')
  if (!result.ok) return refused(result.error)
  if (item.owner !== 'person' && 'bot' in item.owner) tellBot(item.owner.bot, { kind: 'item', item: item.n, text: `The person ${change.kind === 'done' ? 'marked' : 'canceled'} item ${item.n} "${item.title}"${change.kind === 'done' ? ' done' : ''}. Stop working on it.` })
  return { ok: true }
}

/** The person opens a closed item again: its bot is told it is its to do once more. */
function reopenItem(n: unknown): { ok: true } | { ok: false; error: string } {
  if (typeof n !== 'number') return { ok: false, error: NOT_SAVED }
  const result = changeSavedItem(n, { kind: 'reopen', ownerGone: ownerGone(n) }, 'person')
  if (!result.ok) return refused(result.error)
  const { owner, title } = result.item
  if (owner !== 'person' && 'bot' in owner) tellBot(owner.bot, { kind: 'item', item: n, text: `The person opened item ${n} "${title}" again. It is yours to do.` })
  return { ok: true }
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
