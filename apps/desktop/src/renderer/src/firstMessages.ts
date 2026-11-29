// The first message of a session just started, shown in its chat the moment it is sent, before
// the agent has taken it: whichever way it reaches the agent (typed into its terminal once it is
// ready, or written to it straight away), it is told here, and the chat shows it as waiting
// until the conversation has it.

export interface WaitingMessage {
  text: string
  /** Files attached to it. */
  files: number
}

const waiting = new Map<string, WaitingMessage>()
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of listeners) l()
}

/** A session's first message is on its way to the agent. */
export function firstMessageWaiting(sessionId: string, message: WaitingMessage): void {
  waiting.set(sessionId, message)
  tell()
}

/** It reached the agent, or never will (given up): no longer waiting. */
export function firstMessageDone(sessionId: string): void {
  if (waiting.delete(sessionId)) tell()
}

/** The first message waiting for a session's agent; null when none waits. */
export function waitingFirstMessage(sessionId: string): WaitingMessage | null {
  return waiting.get(sessionId) ?? null
}

/** Calls `listener` when a first message starts or stops waiting, until the function returned is called. */
export function onFirstMessage(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
