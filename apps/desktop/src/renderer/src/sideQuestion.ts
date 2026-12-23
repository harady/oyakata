// A side question: a short question to an agent that stays out of the main conversation, asked in a
// small frame over the message box (see chatComposer.tsx). These are the ways in besides typing `/btw`:
// the keyboard shortcut and the offer beside text selected in a reply.

import { acpForksChat, isHere, runsChatOnly, usesAcp, type Session } from '@oyakata/core'

export const SIDE_QUESTION_EVENT = 'oyakata:side-question'

export interface SideQuestionRequest {
  sessionId: string
  /** Text from a reply to ask about, put in the question as a quote. */
  quote?: string
}

/** Opens the side question frame of a chat (or says that it has none), with a quote of a reply when given. */
export function askAside(sessionId: string, quote?: string): void {
  window.dispatchEvent(new CustomEvent<SideQuestionRequest>(SIDE_QUESTION_EVENT, { detail: { sessionId, ...(quote ? { quote } : {}) } }))
}

/** Whether a chat has a side question frame: Codex, Claude Code shown as a chat, and an Antigravity chat with a conversation. */
export function hasSideQuestion(session: Session, canAsk: boolean): boolean {
  // It is asked in a copy of the conversation run on this computer.
  if (!canAsk || !isHere(session.cwd)) return false
  if (usesAcp(session)) return acpForksChat(session.vendor) && !!session.vendorSessionId
  return session.vendor === 'codex' || (session.vendor === 'claude' && runsChatOnly(session))
}

/** The most exchanges a chat's frame goes back through. */
export const SIDE_HISTORY_MAX = 20
