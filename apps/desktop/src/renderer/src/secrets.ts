// Requests for a secret open in each session, as the main process holds them (see main/secrets.ts).
// The chat view shows the one for its session. What the person types is held only by the card,
// and goes to the main process by `answerSecret`: never into the chat's text, a store or a log.

import { useEffect, useSyncExternalStore } from 'react'
import type { SecretRequest } from '@oyakata/core'
import { createListeners } from './listeners'

const bySession = new Map<string, SecretRequest>()
const listeners = createListeners()
let started = false

function start(): void {
  if (started) return
  started = true
  window.oyakata.onSecretRequest((request) => {
    bySession.set(request.sessionId, request)
    listeners.tell()
  })
  window.oyakata.onSecretCleared((id, sessionId) => {
    if (bySession.get(sessionId)?.id !== id) return
    bySession.delete(sessionId)
    listeners.tell()
  })
}

function subscribe(listener: () => void): () => void {
  start()
  return listeners.subscribe(listener)
}

/** The request open in a session right now, if any. */
export function useSecretRequest(sessionId: string): SecretRequest | undefined {
  // One asked before this chat was open is read from the main process.
  useEffect(() => {
    start()
    void window.oyakata.pendingSecrets().then((open) => {
      const request = open.find((r) => r.sessionId === sessionId)
      if (request && !bySession.has(sessionId)) {
        bySession.set(sessionId, request)
        listeners.tell()
      }
    }, () => {})
  }, [sessionId])
  return useSyncExternalStore(subscribe, () => bySession.get(sessionId))
}

/** Gives the value, or null to decline. The card goes when the main process says it was taken. */
export async function answerSecret(request: SecretRequest, value: string | null): Promise<boolean> {
  const ok = await window.oyakata.answerSecret(request.id, value)
  if (bySession.get(request.sessionId)?.id === request.id && (ok || value === null)) {
    bySession.delete(request.sessionId)
    listeners.tell()
  }
  return ok
}
