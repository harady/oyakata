// The chat's drafts: a session's unsent message, where its caret was left, and whether a
// reservation of it is still in flight. Added to from outside the chat, too (App).

import { createListeners } from './listeners'
import { loadJson, saveJson } from './storage'

// Unsent text stays with its session across tabs, views and restarts in this app's local storage.
const DRAFTS_KEY = 'oyakata.chatDrafts'
const draftCarets = new Map<string, number>()
// A reservation can still be in flight when the session's composer is reopened.
const queueingDrafts = new Set<string>()
const queueingListeners = createListeners()
export const subscribeQueueing = queueingListeners.subscribe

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
  queueingListeners.tell()
}

function readDrafts(): Record<string, string> {
  const parsed = loadJson(DRAFTS_KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
}

// What a draft replies to (the quoted words), kept with it until it is sent or cancelled.
const REPLIES_KEY = 'oyakata.chatDraftReplies'

function readReplies(): Record<string, string> {
  const parsed = loadJson(REPLIES_KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
}

// Replies the storage did not take (full or unavailable): kept for this window only. Otherwise
// the storage is read each time, as another window may have changed it.
const unsavedReplies = new Map<string, string>()
// A message on its way: until it has gone or come back, what it replies to is not changed, so a
// message that could not go comes back with its own quote.
const sendingDrafts = new Set<string>()

export function draftReply(sessionId: string): string {
  const excerpt = unsavedReplies.get(sessionId) ?? readReplies()[sessionId]
  return typeof excerpt === 'string' ? excerpt : ''
}

export function isReplyLocked(sessionId: string): boolean {
  return sendingDrafts.has(sessionId) || queueingDrafts.has(sessionId)
}

export function setDraftSending(sessionId: string, sending: boolean): void {
  if (sending) sendingDrafts.add(sessionId)
  else sendingDrafts.delete(sessionId)
  queueingListeners.tell()
}

export function saveDraftReply(sessionId: string, excerpt: string): void {
  unsavedReplies.delete(sessionId)
  const replies = readReplies()
  if (excerpt) replies[sessionId] = excerpt
  else delete replies[sessionId]
  saveJson(REPLIES_KEY, replies)
  if (draftReply(sessionId) !== excerpt) unsavedReplies.set(sessionId, excerpt)
  queueingListeners.tell()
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
  /** Only its words changed: the caret and the keyboard stay where they are. */
  wordsOnly?: boolean
  /** Its words had gone after all: nothing is left to say of a message not sent. */
  sent?: true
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

/** A message given back to the box had gone after all: taken out of it again, unless it was changed since. */
export function takeSentFromDraft(sessionId: string, text: string): void {
  if (draftText(sessionId).trim() !== text.trim() || !text.trim()) return
  saveDraftText(sessionId, '')
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, wordsOnly: true, sent: true } }))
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
  const drafts = readDrafts()
  if (text.trim()) drafts[sessionId] = text
  else delete drafts[sessionId]
  // Storage can be full or unavailable; the draft then lasts only while the box is shown.
  saveJson(DRAFTS_KEY, drafts)
}
