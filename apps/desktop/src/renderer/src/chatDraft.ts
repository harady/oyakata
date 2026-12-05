// The chat's drafts: a session's unsent message, where its caret was left, and whether a
// reservation of it is still in flight. Added to from outside the chat, too (App).

// Unsent text stays with its session across tabs, views and restarts in this app's local storage.
const DRAFTS_KEY = 'oyakata.chatDrafts'
const draftCarets = new Map<string, number>()
// A reservation can still be in flight when the session's composer is reopened.
const queueingDrafts = new Set<string>()
const queueingListeners = new Set<() => void>()
export const subscribeQueueing = (listener: () => void) => {
  queueingListeners.add(listener)
  return () => { queueingListeners.delete(listener) }
}

/** Whether a reservation of this session's draft is still in flight. */
export function isDraftQueueing(sessionId: string): boolean {
  return queueingDrafts.has(sessionId)
}

/** Where the caret was left in a session's draft, to put it back when its box is shown again. */
export function draftCaret(sessionId: string): number | undefined {
  return draftCarets.get(sessionId)
}

export function setDraftCaret(sessionId: string, caret: number): void {
  draftCarets.set(sessionId, caret)
}

export function setDraftQueueing(sessionId: string, queueing: boolean): void {
  if (queueing) queueingDrafts.add(sessionId)
  else queueingDrafts.delete(sessionId)
  for (const listener of queueingListeners) listener()
}

function readDrafts(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function draftText(sessionId: string): string {
  const text = readDrafts()[sessionId]
  return typeof text === 'string' ? text : ''
}

/** A change to a session's saved draft, reflected in the composer that's showing it. */
export const CHAT_DRAFT_EVENT = 'oyakata:chat-draft'
export interface ChatDraftUpdate {
  sessionId: string
  caret?: number
  clearAttachments?: boolean
}

/**
 * Adds a message to the end of a session's chat draft, without sending it (a person reads it over
 * and sends it): its box shows it at once, or when it is next shown.
 */
export function addToChatDraft(sessionId: string, text: string): void {
  const now = draftText(sessionId)
  const value = now.trim() ? `${now.replace(/\s+$/, '')}\n\n${text}` : text
  saveDraftText(sessionId, value)
  if (value.trim()) draftCarets.set(sessionId, value.length)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId } }))
}

/** Adds a file and line reference at the draft's last caret, keeping the rest of the draft. */
export function insertChatReference(sessionId: string, reference: string): void {
  const text = draftText(sessionId)
  const at = Math.min(draftCarets.get(sessionId) ?? text.length, text.length)
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const tail = after && !/^\s/.test(after) ? ' ' : ''
  const inserted = before + lead + reference + tail
  const caret = inserted.length
  saveDraftText(sessionId, inserted + after)
  draftCarets.set(sessionId, caret)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, caret } }))
}

export function saveDraftText(sessionId: string, text: string): void {
  if (!text.trim()) draftCarets.delete(sessionId)
  try {
    const drafts = readDrafts()
    if (text.trim()) drafts[sessionId] = text
    else delete drafts[sessionId]
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts))
  } catch {
    // Storage can be full or unavailable; the draft then lasts only while the box is shown.
  }
}
