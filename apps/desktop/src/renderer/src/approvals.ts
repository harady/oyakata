// Permission prompts open in each session, as the main process holds them
// (see main/approvals.ts). The chat view shows the one for its session.

import { useSyncExternalStore } from 'react'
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

/** The prompt open in a session right now, if any. */
export function useApproval(sessionId: string): ApprovalRequest | undefined {
  return useSyncExternalStore(subscribe, () => bySession.get(sessionId))
}

/** A prompt answered by pressing its key in the terminal: it closes now, and the main process lets it go. */
export function answeredInTerminal(request: ApprovalRequest): void {
  if (bySession.get(request.sessionId)?.id === request.id) {
    bySession.delete(request.sessionId)
    changed()
  }
  window.oyakata.releaseApprovals(request.sessionId)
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
