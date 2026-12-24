// The first message of a session just started, shown in its chat the moment it is sent, before
// the agent has taken it: whichever way it reaches the agent (typed into its terminal once it is
// ready, or written to it straight away), it is told here, and the chat shows it as waiting
// until the conversation has it.

import { createListeners } from './listeners'

export interface WaitingMessage {
  text: string
  /** Files attached to it. */
  files: number
}

const waiting = new Map<string, WaitingMessage>()
/** First messages that did not go: back in the message box, with a word that they were not sent. `closed`: because the app was closed before. */
const unsent = new Map<string, { text: string; closed: boolean }>()
const listeners = createListeners()
const tell = listeners.tell

/** A session's first message is on its way to the agent. */
export function firstMessageWaiting(sessionId: string, message: WaitingMessage): void {
  waiting.set(sessionId, message)
  unsent.delete(sessionId)
  tell()
}

/** It reached the agent, or never will (given up): no longer waiting. */
export function firstMessageDone(sessionId: string): void {
  if (waiting.delete(sessionId)) tell()
}

/** It did not go: no longer waiting, and the chat says so until the next one is sent. `closed`: the app was closed before it could. */
export function firstMessageNotSent(sessionId: string, text: string, closed = false): void {
  waiting.delete(sessionId)
  unsent.set(sessionId, { text, closed })
  tell()
}

/** Another message went since: nothing more is said of the one that did not. */
export function forgetUnsent(sessionId: string): void {
  if (unsent.delete(sessionId)) tell()
}

/** The first message of a session that did not go (firstMessageNotSent); null when there is none. */
export function unsentFirstMessage(sessionId: string): string | null {
  return unsent.get(sessionId)?.text ?? null
}

/** Whether it did not go because the app was closed: nothing failed, and it can be sent at once. */
export function unsentAsClosed(sessionId: string): boolean {
  return unsent.get(sessionId)?.closed ?? false
}

/** The first message waiting for a session's agent; null when none waits. */
export function waitingFirstMessage(sessionId: string): WaitingMessage | null {
  return waiting.get(sessionId) ?? null
}

/**
 * Whether this page holds a first message for any agent: one waits as long as it takes for the person
 * to trust a folder or answer the agent's own question, and it is kept nowhere else.
 */
export function anyFirstMessageWaiting(): boolean {
  return waiting.size > 0
}

/** Calls `listener` when a first message starts or stops waiting, until the function returned is called. */
export function onFirstMessage(listener: () => void): () => void {
  return listeners.subscribe(listener)
}
