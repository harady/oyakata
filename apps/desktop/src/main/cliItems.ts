// `oyakata item`, answered here: the items are the main process's (items.ts). A session acts as
// itself, or as its bot when it is a bot's conversation; links name sessions as `session send`
// does, or web addresses.

import { changeItem, findSession, itemListText, itemShowText, parseItemUntil, parseState, type CliReply, type ItemActor, type ItemOwner, type ItemRequest } from '@oyakata/core'
import { appState } from './appState'
import { botOfSession, listBots } from './bots'
import { allItems, changeSavedItem } from './items'

const botName = (botId: string) => listBots().find((b) => b.id === botId)?.name

const URL = /^https?:\/\/\S+$/i
const URL_MAX = 2000

function names() {
  const state = parseState(appState())
  const sessionName = (id: string) => {
    const s = state?.sessions.find((x) => x.id === id)
    return s ? `${s.title} (${id})` : id
  }
  const ownerName = (owner: ItemOwner) => (owner === 'person' ? 'you' : 'bot' in owner ? `bot ${botName(owner.bot) ?? owner.bot}` : sessionName(owner.session))
  return { state, sessionName, ownerName }
}

export function itemCommand(sessionId: string, request: ItemRequest): CliReply {
  const { state, sessionName, ownerName } = names()
  if (request.action === 'list') return { ok: true, message: itemListText(allItems(), request, ownerName) }
  if (request.action === 'show') {
    const item = allItems().find((i) => i.n === request.n)
    if (!item) return { ok: false, message: `oyakata: there is no item ${request.n}; see oyakata item list` }
    return { ok: true, message: request.json ? JSON.stringify(item, null, 2) : itemShowText(item, ownerName, sessionName) }
  }
  let change = request.change
  if (request.links?.length) {
    if (!state) return { ok: false, message: 'oyakata: the app’s sessions could not be read' }
    const sessions: string[] = []
    const urls: string[] = []
    for (const link of request.links) {
      const word = link.trim()
      if (URL.test(word)) {
        if (word.length > URL_MAX) return { ok: false, message: `oyakata: an address is longer than ${URL_MAX} characters` }
        urls.push(word)
        continue
      }
      const found = findSession(state, word)
      if ('error' in found) return { ok: false, message: `${found.error}. A link is a session (by name or ID) or an address starting with https://` }
      sessions.push(found.session.id)
    }
    change = change.kind === 'add' ? { ...change, links: { sessions, urls } } : change.kind === 'link' ? { ...change, sessions, urls } : change
  }
  if (change.kind === 'set' && change.to === 'waiting' && request.until !== undefined) {
    const until = parseItemUntil(request.until, Date.now())
    if (until === null) return { ok: false, message: `oyakata: --until "${request.until}" is not a time it can take: a date and time (2026-12-20 15:00), or 30m, 2h, 3d from now` }
    change = { ...change, until }
  }
  // The places held for sessions being started for this item are not given to other links.
  const held = change.kind === 'link' ? (starting.get(request.n) ?? 0) : 0
  if (change.kind === 'link' && held) {
    const tried = changeItem(allItems(), request.n, { ...change, sessions: [...change.sessions, ...startingIds(held)] }, actorOf(sessionId), { now: Date.now(), working: () => false })
    if (!tried.ok) return { ok: false, message: `${tried.error} (${held} of them held for sessions being started for it)` }
  }
  const result = changeSavedItem(request.n, change, actorOf(sessionId))
  return result.ok ? { ok: true, message: result.said } : { ok: false, message: result.error }
}

function actorOf(sessionId: string): ItemActor {
  const bot = botOfSession(sessionId)
  return bot ? { session: sessionId, bot: bot.id, ...(bot.homeSessionId === sessionId ? { home: true } : {}) } : { session: sessionId }
}

/** Links held for sessions `session new --item` is starting, by item: each takes a place among its links until it is linked or not started. */
const starting = new Map<number, number>()
/** Stand-ins for the sessions being started, when counting an item's links; never a session's ID. */
const startingIds = (count: number) => Array.from({ length: count }, (_, i) => `\0starting-${i}`)
const release = (n: number) => {
  const left = (starting.get(n) ?? 0) - 1
  if (left > 0) starting.set(n, left)
  else starting.delete(n)
}

/**
 * Why `session new --item n` may not link its session to item n, asked before the session starts;
 * null when it may, and then a place among the item's links is held for it (see itemLinkDone).
 * The new session is counted as one more link, with those being started already.
 */
export function itemLinkRefusal(callerId: string, n: number): CliReply | null {
  const held = (starting.get(n) ?? 0) + 1
  const tried = changeItem(allItems(), n, { kind: 'link', sessions: startingIds(held), urls: [] }, actorOf(callerId), { now: Date.now(), working: () => false })
  if (!tried.ok) return { ok: false, message: tried.error }
  starting.set(n, held)
  return null
}

/** The session `session new --item n` was starting did not start: its place among item n's links is let go. */
export function itemLinkDropped(n: number): void {
  release(n)
}

/** Links a session `session new --item n` started to item n, as the session that started it; what to add to its answer. */
export function linkStartedToItem(callerId: string, startedId: string, n: number): string {
  release(n)
  const linked = changeSavedItem(n, { kind: 'link', sessions: [startedId], urls: [] }, actorOf(callerId))
  return linked.ok ? `Linked it to item ${n}.` : `It could not be linked to item ${n}: ${linked.error.replace(/^oyakata: /, '')}`
}
