// Permission prompts open in each session, as the main process holds them
// (see main/approvals.ts). The chat view shows the one for its session.

import { useEffect, useSyncExternalStore } from 'react'
import type { ApprovalAnswer, ApprovalRequest } from '@oyakata/core'
import { chatTerminal } from './chatTerminal'
import { createListeners } from './listeners'

const bySession = new Map<string, ApprovalRequest>()
const listeners = createListeners()
let started = false
/**
 * Sessions whose prompt was just answered here. The prompt goes at once, the status that says the
 * agent works again a moment later: in between, there is nothing left to answer.
 */
const justAnswered = new Map<string, symbol>()
/** After this long the session does wait for something else, with no prompt to show for it. */
const ANSWER_SETTLES_MS = 5000
/** Prompts whose answer did not reach the computer: they stay, and say so. Only a phone's can. */
const unreached = new Set<string>()
/** A newer event for the chat takes precedence over an in-flight list from the main process. */
const reading = new Map<string, symbol>()

function changed(): void {
  listeners.tell()
}

function start(): void {
  if (started) return
  started = true
  window.oyakata.onApprovalRequest((request) => {
    reading.delete(request.sessionId)
    bySession.set(request.sessionId, request)
    justAnswered.delete(request.sessionId)
    changed()
  })
  window.oyakata.onApprovalCleared((id, sessionId) => {
    unreached.delete(id)
    reading.delete(sessionId)
    if (bySession.get(sessionId)?.id !== id) return
    bySession.delete(sessionId)
    changed()
  })
}

function subscribe(listener: () => void): () => void {
  start()
  return listeners.subscribe(listener)
}

// Sessions shown as a chat now, told to the main process. A question the agent shows only
// after the hook answers (`waitsForChat`, Codex) is held only for these, and let go when its
// session leaves the list, so the agent's own prompt appears in the terminal instead of nothing.
const chatsShown = new Map<string, number>()
/** A chat that is taken down and put up again at once (a re-render) does not let go of its question. */
const SETTLE_MS = 300
let tellTimer: ReturnType<typeof setTimeout> | null = null

function tellChatsShown(): void {
  if (tellTimer) clearTimeout(tellTimer)
  tellTimer = setTimeout(() => {
    tellTimer = null
    window.oyakata.setChatsShown([...chatsShown.keys()])
  }, SETTLE_MS)
}

/** Reports the chats on screen, including those still mounted when a phone reconnects. */
export function reportOpenChats(): void {
  if (chatsShown.size) window.oyakata.setChatsShown([...chatsShown.keys()])
}

/** Says that a session's chat is on screen while the calling component is mounted. */
export function useChatShown(sessionId: string): void {
  useEffect(() => {
    start()
    const first = !chatsShown.has(sessionId)
    chatsShown.set(sessionId, (chatsShown.get(sessionId) ?? 0) + 1)
    // Shown: told at once, so a question that arrives right away is held for it.
    if (first) reportOpenChats()
    return () => {
      const n = (chatsShown.get(sessionId) ?? 1) - 1
      if (n > 0) chatsShown.set(sessionId, n)
      else chatsShown.delete(sessionId)
      // Switched to the terminal, or the tab closed: the terminal must show the prompt.
      tellChatsShown()
    }
  }, [sessionId])
}

/** The prompt open in a session right now, if any. */
export function useApproval(sessionId: string, waiting: boolean): ApprovalRequest | undefined {
  // Recover the actual question when opening a background chat or receiving its waiting status.
  // The status and the question are delivered independently.
  useEffect(() => {
    start()
    if (reading.has(sessionId)) return
    const token = Symbol()
    reading.set(sessionId, token)
    void window.oyakata.pendingApprovals().then((open) => {
      if (reading.get(sessionId) !== token) return
      reading.delete(sessionId)
      const request = open.find((r) => r.sessionId === sessionId)
      if (!request && !bySession.has(sessionId)) return
      if (request) bySession.set(sessionId, request)
      else bySession.delete(sessionId)
      changed()
    }, () => {
      if (reading.get(sessionId) === token) reading.delete(sessionId)
    })
  }, [sessionId, waiting])
  return useSyncExternalStore(subscribe, () => bySession.get(sessionId))
}

/** Whether this session's prompt was answered here a moment ago, and its status has yet to follow. */
export function useJustAnswered(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => justAnswered.has(sessionId))
}

export const isUnreached = (id: string): boolean => unreached.has(id)

/** Whether the last answer given here to this prompt did not reach the computer. */
export function useUnreached(id: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => id !== undefined && unreached.has(id))
}

/** Answers from the chat. The prompt disappears when the main process confirms it. */
export async function answer(request: ApprovalRequest, a: ApprovalAnswer): Promise<boolean> {
  // Noted before it is sent: the prompt may be cleared before the answer to this call is back.
  const token = Symbol()
  justAnswered.set(request.sessionId, token)
  if (unreached.delete(request.id)) changed()
  const forget = () => {
    if (justAnswered.get(request.sessionId) !== token) return
    justAnswered.delete(request.sessionId)
    changed()
  }
  const ok = await window.oyakata.answerApproval(request.id, a).catch((err) => {
    forget()
    throw err
  })
  // Nobody can say it was answered: the prompt stays, to be answered again by hand.
  if (ok === 'unreached') {
    forget()
    unreached.add(request.id)
    changed()
    return false
  }
  if (ok) setTimeout(forget, ANSWER_SETTLES_MS)
  else forget()
  if (ok) chatTerminal().approvalAnswered(request.sessionId)
  // Already answered in the terminal: drop the stale question.
  if (!ok && bySession.get(request.sessionId)?.id === request.id) {
    bySession.delete(request.sessionId)
    changed()
  }
  return ok
}
