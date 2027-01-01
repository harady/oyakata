// The side chats of this window: for each session, what was asked beside its conversation and answered,
// and what is typed for it now. Kept until the app closes, whatever is shown meanwhile; the copy of the
// conversation that answers is the main process's (see main/sideChats.ts).

import { useSyncExternalStore } from 'react'
import type { Session } from '@oyakata/core'
import type { CodexSideReply } from '../../shared/api'
import { chatTerminal } from './chatTerminal'
import { createListeners } from './listeners'
import { SIDE_HISTORY_MAX, sideQuestionText, sideQuote, sideTooLong, type SideAsked } from './sideQuestion'

export type SideProblem = Extract<CodexSideReply, { ok: false }>['error'] | 'too-long'

/** A question and its answer; or one that got none, with why, kept to be read. */
export type SideExchange = SideAsked & ({ answer: string; failed?: never } | { answer?: never; failed: SideProblem })

export interface SideChatState {
  /** The conversation it is beside: another one of the same session has a side chat of its own. */
  of: string | undefined
  exchanges: readonly SideExchange[]
  /** What is asked now. */
  asking?: SideAsked & { id: string }
  problem?: SideProblem
  /** What is typed in its box, and the part of a reply it is about. */
  text: string
  quoted: string
  /** Counts the times it was opened: its box takes the keyboard each time. */
  opened: number
}

const chats = new Map<string, SideChatState>()
const { subscribe, tell } = createListeners()

function change(sessionId: string, next: Partial<SideChatState>): void {
  const now = chats.get(sessionId)
  if (!now) return
  chats.set(sessionId, { ...now, ...next })
  tell()
}

/** The side chat of a session as it stands; none before it is first opened, nor of an earlier conversation. */
export function sideChatOf(session: Pick<Session, 'id' | 'vendorSessionId'>): SideChatState | undefined {
  const chat = chats.get(session.id)
  // Opened before the conversation had its name, it is beside this one: nothing could be answered in it till now.
  return chat && (chat.of === session.vendorSessionId || chat.of === undefined) ? chat : undefined
}

export function useSideChat(session: Pick<Session, 'id' | 'vendorSessionId'> | undefined): SideChatState | undefined {
  return useSyncExternalStore(subscribe, () => session && sideChatOf(session))
}

function stop(sessionId: string): void {
  const asking = chats.get(sessionId)?.asking
  if (asking) chatTerminal().cancelCodexSideQuestion?.(sessionId, asking.id)
}

// The sidebar at the right, where there is one (a phone's page has none): it shows the side chat, or says
// that it has no room.
let sidebar: (() => boolean) | undefined
export function setSideChatPlace(show: () => boolean): void {
  sidebar = show
}

/** Opens a session's side chat, with a part of a reply to ask about when given; false when it is to be shown over the message box. */
export function openSideChat(session: Session, quote?: string): boolean {
  const now = sideChatOf(session)
  if (!now) stop(session.id)
  chats.set(session.id, { ...(now ?? { exchanges: [], text: '', quoted: '' }), of: session.vendorSessionId, ...(quote ? { quoted: sideQuote(quote) } : {}), opened: (now?.opened ?? 0) + 1 })
  tell()
  return sidebar?.() ?? false
}

/** Put away: one with nothing said or typed in it is gone. */
export function leaveSideChat(sessionId: string): void {
  const chat = chats.get(sessionId)
  if (!chat || chat.exchanges.length || chat.asking || chat.text.trim() || chat.quoted) return
  chats.delete(sessionId)
  tell()
}

export function typeInSideChat(sessionId: string, typed: { text?: string; quoted?: string }): void {
  change(sessionId, typed)
}

/** Asks a question; false while another is being answered, or when it is too long, which the side chat then says. */
export function askSideChat(session: Session, asked: SideAsked): boolean {
  const ask = chatTerminal().askCodexSideQuestion
  const chat = sideChatOf(session)
  if (!ask || !chat || chat.asking || !asked.text.trim()) return false
  if (sideTooLong(asked)) {
    change(session.id, { problem: 'too-long' })
    return false
  }
  const id = crypto.randomUUID()
  const before = chat.exchanges.filter((e) => e.failed === undefined).slice(-SIDE_HISTORY_MAX).map((e) => ({ question: sideQuestionText(e), answer: e.answer! }))
  change(session.id, { of: session.vendorSessionId, asking: { ...asked, id }, problem: undefined })
  void ask(session, id, sideQuestionText(asked), before).catch((): CodexSideReply => ({ ok: false, error: 'failed' })).then((reply) => {
    const now = chats.get(session.id)
    // Started anew, or of another conversation by now.
    if (!now || now.asking?.id !== id) return
    if (reply.ok) return change(session.id, { asking: undefined, exchanges: [...now.exchanges, { ...asked, answer: reply.answer }] })
    // Not answered: what was asked goes back in the box, to ask again. With something else typed there by now,
    // it stays above instead, with why it has no answer.
    change(session.id, now.text
      ? { asking: undefined, exchanges: [...now.exchanges, { ...asked, failed: reply.error }] }
      : { asking: undefined, problem: reply.error, text: asked.text, quoted: now.quoted || asked.quote })
  })
  return true
}

/** Asks what is typed in the box, which is then empty for the next question. */
export function askTyped(session: Session): void {
  const chat = sideChatOf(session)
  if (chat && askSideChat(session, { quote: chat.quoted, text: chat.text })) change(session.id, { text: '', quoted: '' })
}

export function stopSideChat(sessionId: string): void {
  stop(sessionId)
}

/** Starts anew, from the conversation as it is now. */
export function startSideChatAnew(session: Session): void {
  stop(session.id)
  const chat = sideChatOf(session)
  if (chat) change(session.id, { exchanges: [], asking: undefined, problem: undefined, opened: chat.opened + 1 })
}
