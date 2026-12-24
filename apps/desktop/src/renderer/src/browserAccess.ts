// The card that asks to let a session's agent use a browser tab, open in each session as the main
// process holds it (see main/agentBrowser.ts). The chat view shows the one for its session.

import { useEffect, useSyncExternalStore } from 'react'
import type { BrowserAccessAnswer, BrowserAccessRequest } from '@oyakata/core'
import { createListeners } from './listeners'

const bySession = new Map<string, BrowserAccessRequest>()
const listeners = createListeners()
let started = false

function start(): void {
  if (started) return
  started = true
  window.oyakata.onBrowserAccessRequest((request) => {
    bySession.set(request.sessionId, request)
    listeners.tell()
  })
  window.oyakata.onBrowserAccessCleared((id, sessionId) => {
    if (bySession.get(sessionId)?.id !== id) return
    bySession.delete(sessionId)
    listeners.tell()
  })
}

function subscribe(listener: () => void): () => void {
  start()
  return listeners.subscribe(listener)
}

/** The card open in a session right now, if any. */
export function useBrowserAccess(sessionId: string): BrowserAccessRequest | undefined {
  // One asked before this chat was open is read from the main process.
  useEffect(() => {
    start()
    void window.oyakata.pendingBrowserAccess().then((open) => {
      const request = open.find((r) => r.sessionId === sessionId)
      if (request && !bySession.has(sessionId)) {
        bySession.set(sessionId, request)
        listeners.tell()
      }
    }, () => {})
  }, [sessionId])
  return useSyncExternalStore(subscribe, () => bySession.get(sessionId))
}

/** Allows or refuses. The card goes when the main process says it was taken. */
export async function answerBrowserAccess(request: BrowserAccessRequest, answer: BrowserAccessAnswer): Promise<boolean> {
  const ok = await window.oyakata.answerBrowserAccess(request.id, answer)
  if (ok && bySession.get(request.sessionId)?.id === request.id) {
    bySession.delete(request.sessionId)
    listeners.tell()
  }
  return ok
}
