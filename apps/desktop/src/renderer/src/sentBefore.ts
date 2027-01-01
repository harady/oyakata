// What was kept as sent (sentCards.ts) when the app last went, looked at as it opens again. An agent
// that ended with the app reads nothing more: what its conversation does not have was not delivered.
// The chat says so at once, even while the agent, started again, goes on with the turn that was cut
// off. A session no chat is open on is looked at too, and marked unread: its messages would
// otherwise be told of only once someone opened it. Nothing is sent again by the app.
//
// Only sessions something was kept for are looked at, one after another.

import { isHere, isOverSsh, sentBeforeRead, undelivered, usesAcp, type ChatItem, type SentMessage, type Session, type SessionStatus } from '@oyakata/core'
import { useSyncExternalStore } from 'react'
import { createListeners } from './listeners.ts'
import { keepSentCards, keptSessions, ofConversation, restoredSentCards } from './sentCards.ts'

/** How long an agent that ran on must have been at rest, as in a chat (SENT_SETTLE_MS in chat.tsx). */
const REST_MS = 8000

/** Sessions whose agent did not run any more as this page opened. */
const ended = new Set<string>()
const listeners = createListeners()
/** The chats on the page, which say it themselves. */
const onPage = new Map<string, number>()

export function chatOnPage(sessionId: string): () => void {
  onPage.set(sessionId, (onPage.get(sessionId) ?? 0) + 1)
  return () => {
    const n = (onPage.get(sessionId) ?? 1) - 1
    if (n) onPage.set(sessionId, n)
    else onPage.delete(sessionId)
  }
}

export function useEndedBefore(sessionId: string): boolean {
  return useSyncExternalStore(listeners.subscribe, () => ended.has(sessionId))
}

/** The messages with those kept from before the page opened settled: not delivered, or gone if the conversation has them, or went on past them with `more` of it not read. Their agent reads nothing more of them, which is what files sent alone wait to be told by (see undelivered). */
export function settleKept(sent: readonly SentMessage[], items: readonly ChatItem[], more = false, own?: (text: string) => boolean): SentMessage[] {
  return sent.flatMap((m) => (!m.kept || m.lost ? [m] : undelivered({ ...m, gone: true }, items) && !sentBeforeRead(m, items, more, own) ? [{ ...m, lost: true }] : []))
}

export interface KeptParts {
  sessions: () => readonly Session[]
  /** Whether its agent runs, from before the app or this page opened. */
  running: (sessionId: string) => Promise<boolean>
  /** The end of its conversation, and whether there is more before it; null when it could not be read. */
  read: (session: Session) => Promise<{ items: readonly ChatItem[]; more: boolean } | null>
  /** Whether a message is the app's own, asking an agent that ended to go on. */
  own?: (text: string) => boolean
  /** Whether the app still has a message of its own to give it, shown in its place. */
  waits: (sessionId: string) => boolean
  statusOf: (sessionId: string) => SessionStatus
  onStatus: (listener: (sessionId: string, status: SessionStatus) => void) => void
  markUnread: (sessionId: string) => void
  kept?: { ids: typeof keptSessions; cards: typeof restoredSentCards; keep: typeof keepSentCards }
}

/** `mine`: whether this window looks at the sessions no chat is open on (one of the windows does). */
export async function lookAtKept(parts: KeptParts, mine: Promise<boolean>): Promise<void> {
  const kept = parts.kept ?? { ids: keptSessions, cards: restoredSentCards, keep: keepSentCards }
  const session = (id: string) => parts.sessions().find((s) => s.id === id)
  const ranOn = new Set<string>()
  // Asked at once, before this page starts any of them.
  await Promise.all(kept.ids().map(async (id) => {
    const s = session(id)
    if (!s) return
    // On another machine the agent may run on, not reached yet as the page opens, and one over ACP has no conversation to read until it runs.
    if (!isHere(s.cwd) || usesAcp(s) || (await parts.running(id).catch(() => true))) ranOn.add(id)
    else ended.add(id)
  }))
  if (!ended.size && !ranOn.size) return
  listeners.tell()
  if (!(await mine)) return
  const look = async (id: string): Promise<void> => {
    const s = session(id)
    const open = () => onPage.has(id) || parts.waits(id)
    if (!s || s.archived || open() || !kept.cards(id).some((m) => !m.lost)) return
    if (!ofConversation(kept.cards(id), s.vendorSessionId).some((m) => !m.lost)) return kept.keep(id, ofConversation(kept.cards(id), s.vendorSessionId))
    const end = await parts.read(s).catch(() => null)
    if (!end || open()) return
    // Read again: another window's chat may have settled them meanwhile.
    const cards = kept.cards(id)
    const left = settleKept(ofConversation(cards, s.vendorSessionId), end.items, end.more, parts.own)
    kept.keep(id, left)
    if (left.some((m) => m.lost && !cards.some((c) => c.id === m.id && c.lost))) parts.markUnread(id)
  }
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const heard = (id: string, status: SessionStatus): void => {
    if (!ranOn.has(id)) return
    clearTimeout(timers.get(id))
    const s = session(id)
    if (status === 'working' || status === 'needs-approval' || status === 'not-started' || (status === 'exited' && !!s && isOverSsh(s.cwd))) return
    timers.set(id, setTimeout(() => {
      ranOn.delete(id)
      void look(id)
    }, REST_MS))
  }
  parts.onStatus(heard)
  for (const id of ranOn) heard(id, parts.statusOf(id))
  for (const id of ended) await look(id)
}
