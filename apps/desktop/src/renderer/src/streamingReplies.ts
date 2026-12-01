// The reply a stream-mode session is writing (see claudeStream.ts in core), followed for every
// such session while the window is open, so a chat shown later has it too.

import { useSyncExternalStore } from 'react'
import { NO_STREAMING_REPLY, reduceStreamingReply, type StreamingReply } from '@oyakata/core'

const replies = new Map<string, StreamingReply>()
const queued = new Set<string>()
const listeners = new Set<() => void>()
let following = false

function follow(): void {
  if (following) return
  following = true
  window.oyakata.onStreamEvent((sessionId, event) => {
    if (event.kind === 'send-queued') {
      if (event.pending) queued.add(sessionId)
      else queued.delete(sessionId)
      for (const l of listeners) l()
      return
    }
    const was = replies.get(sessionId) ?? NO_STREAMING_REPLY
    const next = reduceStreamingReply(was, event)
    if (next === was) return
    if (next === NO_STREAMING_REPLY) replies.delete(sessionId)
    else replies.set(sessionId, next)
    for (const l of listeners) l()
  })
  // An ended process writes no more of its reply.
  window.oyakata.onExit((sessionId) => {
    const hadReply = replies.delete(sessionId)
    if (!queued.delete(sessionId) && !hadReply) return
    for (const l of listeners) l()
  })
}

const subscribe = (listener: () => void) => {
  follow()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The reply the session is writing now; empty when it writes none. */
export function useStreamingReply(sessionId: string): StreamingReply {
  return useSyncExternalStore(subscribe, () => streamingReplyOf(sessionId))
}

export function streamingReplyOf(sessionId: string): StreamingReply {
  return replies.get(sessionId) ?? NO_STREAMING_REPLY
}

export function useStreamMessagesQueued(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => queued.has(sessionId))
}
