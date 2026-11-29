// Permission prompts open in each session, as the main process holds them
// (see main/approvals.ts). The chat view shows the one for its session.

import { useEffect, useSyncExternalStore } from 'react'
import type { ApprovalAnswer, ApprovalRequest } from '@oyakata/core'
import { approvalAnswered } from './terminalPool'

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
    // Given a moment for a chat that is about to show it.
    if (request.waitsForChat) setTimeout(() => releaseUnlessShown(request.sessionId), LOOK_MS)
  })
  window.oyakata.onApprovalCleared((id, sessionId) => {
    if (bySession.get(sessionId)?.id !== id) return
    bySession.delete(sessionId)
    changed()
  })
  void window.oyakata.pendingApprovals().then((open) => {
    for (const r of open) if (!bySession.has(r.sessionId)) bySession.set(r.sessionId, r)
    if (open.length) changed()
    for (const r of open) if (r.waitsForChat) setTimeout(() => releaseUnlessShown(r.sessionId), LOOK_MS)
  })
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Sessions shown as a chat now. A question the agent shows only after the hook answers
// (`waitsForChat`, Codex) is let go when its session is not one of them, so the agent's
// own prompt appears in the terminal instead of nothing.
const chatsShown = new Map<string, number>()
const LOOK_MS = 300

function releaseUnlessShown(sessionId: string): void {
  if (chatsShown.get(sessionId)) return
  const r = bySession.get(sessionId)
  if (r?.waitsForChat) window.oyakata.releaseApprovals(sessionId)
}

/** Says that a session's chat is on screen while the calling component is mounted. */
export function useChatShown(sessionId: string): void {
  useEffect(() => {
    chatsShown.set(sessionId, (chatsShown.get(sessionId) ?? 0) + 1)
    return () => {
      const n = (chatsShown.get(sessionId) ?? 1) - 1
      if (n > 0) chatsShown.set(sessionId, n)
      else chatsShown.delete(sessionId)
      // Switched to the terminal, or the tab closed: the terminal must show the prompt.
      setTimeout(() => releaseUnlessShown(sessionId), LOOK_MS)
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
  if (ok) approvalAnswered(request.sessionId)
  // Already answered in the terminal: drop the stale question.
  if (!ok && bySession.get(request.sessionId)?.id === request.id) {
    bySession.delete(request.sessionId)
    changed()
  }
  return ok
}
