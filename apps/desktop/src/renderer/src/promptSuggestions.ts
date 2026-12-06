// The next message Claude Code predicts the person will send (see `prompt-suggestion` in
// claudeStream.ts in core), kept for each session while the window is open, so a chat shown
// later has it too. It stays until the person sends something, or a new reply begins.

import { useSyncExternalStore } from 'react'
import { createListeners } from './listeners'

const suggestions = new Map<string, string>()
const listeners = createListeners()
let following = false

const tell = listeners.tell

function drop(sessionId: string): void {
  if (suggestions.delete(sessionId)) tell()
}

function follow(): void {
  if (following) return
  following = true
  window.oyakata.onStreamEvent((sessionId, event) => {
    if (event.kind === 'prompt-suggestion') {
      suggestions.set(sessionId, event.text)
      tell()
    } else if (event.kind === 'message-start') drop(sessionId)
  })
  window.oyakata.onExit(drop)
}

const subscribe = (listener: () => void) => {
  follow()
  return listeners.subscribe(listener)
}

/** What the session's agent predicts is sent next: '' when it offers none. */
export function usePromptSuggestion(sessionId: string): string {
  return useSyncExternalStore(subscribe, () => suggestions.get(sessionId) ?? '')
}

/** The person sent something, or took the suggestion: it is not offered again. */
export function dropPromptSuggestion(sessionId: string): void {
  drop(sessionId)
}
