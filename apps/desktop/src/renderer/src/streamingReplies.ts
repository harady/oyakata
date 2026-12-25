// The reply a stream-mode session is writing (see claudeStream.ts in core), followed for every
// such session while the window is open, so a chat shown later has it too.

import { useSyncExternalStore } from 'react'
import { cutReply, NO_STREAMING_REPLY, reduceStreamingReply, type StreamingReply } from '@oyakata/core'
import { keepCutReply } from './cutReplies'
import { createListeners } from './listeners'

const replies = new Map<string, StreamingReply>()
const queued = new Set<string>()
/** Those whose conversation Codex does not answer for. */
const stuck = new Set<string>()
const progress = new Map<string, { threadId: string; lines: ReadonlyMap<string, string> }>()
const listeners = createListeners()
let following = false

// The pieces of a reply come many to a frame, and each shown chat is drawn again for each: told
// once a frame instead, they show as soon as now. Its end (a turn ending, stopped, the process
// gone) is told at once. A window not drawn (hidden, minimised) has no frames: then soon after.
let pending = false
let frame = 0
let timer: ReturnType<typeof setTimeout> | undefined
const FALLBACK_MS = 250
/** What was written is let go this long after the turn's end, should the file never write it. */
const ENDED_KEPT_MS = 5000

function tell(): void {
  pending = false
  if (frame) cancelAnimationFrame(frame)
  if (timer) clearTimeout(timer)
  frame = 0
  timer = undefined
  listeners.tell()
}

function tellSoon(): void {
  if (pending) return
  pending = true
  frame = requestAnimationFrame(tell)
  timer = setTimeout(tell, FALLBACK_MS)
}

function follow(): void {
  if (following) return
  following = true
  window.oyakata.onStreamEvent((sessionId, event) => {
    if (event.kind === 'codex-progress') {
      const before = progress.get(sessionId)
      const lines = new Map(before?.threadId === event.threadId ? before.lines : undefined)
      if (event.message) lines.set(event.itemId, event.message)
      else lines.delete(event.itemId)
      if (lines.size) progress.set(sessionId, { threadId: event.threadId, lines })
      else progress.delete(sessionId)
      tellSoon()
      return
    }
    if (event.kind === 'send-queued') {
      if (event.pending) queued.add(sessionId)
      else queued.delete(sessionId)
      if (event.stuck) stuck.add(sessionId)
      else stuck.delete(sessionId)
      tell()
      return
    }
    const was = replies.get(sessionId) ?? NO_STREAMING_REPLY
    if (event.kind === 'reply-cut') {
      const cut = cutReply(was, event)
      if (cut) keepCutReply(cut)
    }
    const next = reduceStreamingReply(was, event)
    if (next === was) return
    if (next === NO_STREAMING_REPLY) {
      replies.delete(sessionId)
      tell()
      return
    }
    replies.set(sessionId, next)
    if (next.ended && !was.ended)
      setTimeout(() => {
        // Let go of what is there, though a later event (a rest, an allowance) made it another object.
        if (!replies.get(sessionId)?.ended || replies.get(sessionId)?.messageId !== next.messageId) return
        replies.delete(sessionId)
        tell()
      }, ENDED_KEPT_MS)
    // Pieces of text once a frame, the first of a reply at once; all else at once.
    if (event.kind === 'text-delta' && was.blocks.length) tellSoon()
    else tell()
  })
  // An ended process writes no more of its reply.
  window.oyakata.onExit((sessionId) => {
    const hadReply = replies.delete(sessionId)
    const hadProgress = progress.delete(sessionId)
    stuck.delete(sessionId)
    if (!queued.delete(sessionId) && !hadReply && !hadProgress) return
    tell()
  })
}

const subscribe = (listener: () => void) => {
  follow()
  return listeners.subscribe(listener)
}

/** The reply the session is writing now; empty when it writes none. */
export function useStreamingReply(sessionId: string): StreamingReply {
  return useSyncExternalStore(subscribe, () => streamingReplyOf(sessionId))
}

export function streamingReplyOf(sessionId: string): StreamingReply {
  return replies.get(sessionId) ?? NO_STREAMING_REPLY
}

export function useToolProgress(sessionId: string, threadId?: string): ReadonlyMap<string, string> | undefined {
  const current = useSyncExternalStore(subscribe, () => progress.get(sessionId))
  return current?.threadId === threadId ? current?.lines : undefined
}

/** Whether messages wait for a conversation Codex does not answer for. */
export function useStreamMessagesStuck(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => stuck.has(sessionId))
}

export function useStreamMessagesQueued(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => queued.has(sessionId))
}
