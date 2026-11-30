// Permission prompts open in each session, as the main process holds them
// (see main/approvals.ts). The chat view shows the one for its session.

import { useEffect, useSyncExternalStore } from 'react'
import type { ApprovalAnswer, ApprovalRequest } from '@oyakata/core'
import { chatTerminal } from './chatTerminal'

const bySession = new Map<string, ApprovalRequest>()
const listeners = new Set<() => void>()
let started = false

function changed(): void {
  for (const l of listeners) l()
}

function start(): void {
  if (started) return
  started = true
  window.oyakata.onApprovalRequest((request) => {
    bySession.set(request.sessionId, request)
    changed()
  })
  window.oyakata.onApprovalCleared((id, sessionId) => {
    if (bySession.get(sessionId)?.id !== id) return
    bySession.delete(sessionId)
    changed()
  })
  void window.oyakata.pendingApprovals().then((open) => {
    for (const r of open) if (!bySession.has(r.sessionId)) bySession.set(r.sessionId, r)
    if (open.length) changed()
  })
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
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

/** Says that a session's chat is on screen while the calling component is mounted. */
export function useChatShown(sessionId: string): void {
  useEffect(() => {
    start()
    const first = !chatsShown.has(sessionId)
    chatsShown.set(sessionId, (chatsShown.get(sessionId) ?? 0) + 1)
    // Shown: told at once, so a question that arrives right away is held for it.
    if (first) window.oyakata.setChatsShown([...chatsShown.keys()])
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
export function useApproval(sessionId: string): ApprovalRequest | undefined {
  return useSyncExternalStore(subscribe, () => bySession.get(sessionId))
}

/** Answers from the chat. The prompt disappears when the main process confirms it. */
export async function answer(request: ApprovalRequest, a: ApprovalAnswer): Promise<boolean> {
  const ok = await window.oyakata.answerApproval(request.id, a)
  if (ok) chatTerminal().approvalAnswered(request.sessionId)
  // Already answered in the terminal: drop the stale question.
  if (!ok && bySession.get(request.sessionId)?.id === request.id) {
    bySession.delete(request.sessionId)
    changed()
  }
  return ok
}
