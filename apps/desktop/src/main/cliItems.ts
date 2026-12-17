// `oyakata item`, answered here: the items are the main process's (items.ts). A session acts as
// itself, or as its bot when it is a bot's conversation; links name sessions as `session send`
// does, or web addresses.

import { changeItem, findSession, itemListText, itemShowText, parseItemUntil, parseState, type CliReply, type ItemActor, type ItemOwner, type ItemRequest } from '@oyakata/core'
import { appState } from './appState'
import { botOfSession, listBots } from './bots'
import { allItems, changeKeptItem } from './items'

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
  const result = changeKeptItem(request.n, change, actorOf(sessionId))
  return result.ok ? { ok: true, message: result.said } : { ok: false, message: result.error }
}

function actorOf(sessionId: string): ItemActor {
  const bot = botOfSession(sessionId)
  return bot ? { session: sessionId, bot: bot.id } : { session: sessionId }
}

/** Why `session new --item n` may not link its session to item n, asked before the session starts; null when it may. */
export function itemLinkRefusal(callerId: string, n: number): CliReply | null {
  const tried = changeItem(allItems(), n, { kind: 'link', sessions: [callerId], urls: [] }, actorOf(callerId), { now: Date.now(), working: () => false })
  return tried.ok ? null : { ok: false, message: tried.error }
}

/** Links a session `session new --item n` started to item n, as the session that started it; what to add to its answer. */
export function linkStartedToItem(callerId: string, startedId: string, n: number): string {
  const linked = changeKeptItem(n, { kind: 'link', sessions: [startedId], urls: [] }, actorOf(callerId))
  return linked.ok ? `Linked it to item ${n}.` : `It could not be linked to item ${n}: ${linked.error.replace(/^oyakata: /, '')}`
}
