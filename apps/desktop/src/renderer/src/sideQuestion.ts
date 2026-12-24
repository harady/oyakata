// A side question: one to an agent that stays out of the main conversation, asked in the chat's side chat
// (see sideChat.tsx). These are the ways in besides typing `/btw`: the keyboard shortcut and the offer
// beside text selected in a reply.

import { acpForksChat, formatChatQuote, runsChatOnly, usesAcp, type Session } from '@oyakata/core'

export const SIDE_QUESTION_EVENT = 'oyakata:side-question'

export interface SideQuestionRequest {
  sessionId: string
  /** Text from a reply to ask about: shown in a line over the box, and sent as a quote before the question. */
  quote?: string
}

/** Opens the side chat of a chat (or says that it has none), with a quote of a reply when given. */
export function askAside(sessionId: string, quote?: string): void {
  window.dispatchEvent(new CustomEvent<SideQuestionRequest>(SIDE_QUESTION_EVENT, { detail: { sessionId, ...(quote ? { quote } : {}) } }))
}

export const MESSAGE_BOX_EVENT = 'oyakata:message-box'

export interface MessageBoxRequest {
  sessionId: string
  /** Added to what is typed there. */
  quote?: string
}

/** Goes to a chat's message box, with something said in its side chat when given. */
export function putInMessageBox(sessionId: string, quote?: string): void {
  window.dispatchEvent(new CustomEvent<MessageBoxRequest>(MESSAGE_BOX_EVENT, { detail: { sessionId, ...(quote ? { quote } : {}) } }))
}

/** Whether a chat has a side chat: Codex, Claude Code shown as a chat, and an Antigravity chat with a conversation. */
export function hasSideQuestion(session: Session, canAsk: boolean): boolean {
  if (!canAsk) return false
  if (usesAcp(session)) return acpForksChat(session.vendor) && !!session.vendorSessionId
  return session.vendor === 'codex' || (session.vendor === 'claude' && runsChatOnly(session))
}

/** The longest question the main process takes, with its quote (see main/*SideQuestion.ts). */
const SIDE_QUESTION_MAX = 8000
/** The most of it a quote takes: the rest is for the question. */
const SIDE_QUOTE_MAX = 6000

/** The text to quote, a very long one cut short with "…". */
export function sideQuote(selected: string): string {
  const words = Array.from(selected.trim())
  // Each line gets a "> " of its own, so what is over is worked out from the quote as it is sent.
  for (let over = formatChatQuote(words.join('')).length - SIDE_QUOTE_MAX; over > 0; over = formatChatQuote(`${words.join('')}…`).length - SIDE_QUOTE_MAX) words.length = Math.max(0, words.length - Math.ceil(over / 2))
  const kept = words.join('')
  return kept.length < selected.trim().length ? `${kept.trimEnd()}…` : kept
}

export interface SideAsked {
  quote: string
  text: string
}

export const firstLine = (quote: string): string | undefined => quote.split('\n').find((line) => line.trim())

/** What the agent is sent: the quote, then the question. */
export const sideQuestionText = ({ quote, text }: SideAsked): string => `${formatChatQuote(quote)}${text}`

/** Whether it is longer than the main process takes: what was typed before the quote was added, or after `/btw`, had no limit. */
export const sideTooLong = (asked: SideAsked): boolean => sideQuestionText(asked).length > SIDE_QUESTION_MAX

/** How long the question may be beside its quote. */
export const sideTextMax = (quote: string): number => SIDE_QUESTION_MAX - formatChatQuote(quote).length

/** The most exchanges a new copy of the conversation is told of. */
export const SIDE_HISTORY_MAX = 20
