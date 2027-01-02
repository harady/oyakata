// The chat's drafts: a session's unsent message, where its caret was left, and whether a
// reservation of it is still in flight. Added to from outside the chat, too (App).

import { createListeners } from './listeners.ts'
import { loadJson, saveItem, saveJson } from './storage.ts'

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

// Which of the replies quote an item's question, to head them as that: the excerpt, so that one
// given back after it could not go is still known.
const ITEM_REPLIES_KEY = 'oyakata.chatDraftItemReplies'

function readItemReplies(): Record<string, string> {
  const parsed = loadJson(ITEM_REPLIES_KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
}

export function isItemReply(sessionId: string, excerpt: string): boolean {
  return !!excerpt && readItemReplies()[sessionId] === excerpt
}

/**
 * Quotes an item's question in a session's box, for the person to say what they will about it. A
 * reply already being written there is left as it is, and so are the words in the box. A question
 * quoted before with nothing written or attached under it (`attached`) gives way to this one.
 */
export function quoteItemQuestion(sessionId: string, excerpt: string, attached: boolean): void {
  const reply = draftReply(sessionId)
  const untouched = isItemReply(sessionId, reply) && !draftText(sessionId).trim() && !attached
  if (isReplyLocked(sessionId) || (reply && !untouched)) return
  saveJson(ITEM_REPLIES_KEY, { ...readItemReplies(), [sessionId]: excerpt })
  saveDraftReply(sessionId, excerpt)
}

// What this window wrote in a session's draft, for as long as the page lasts. The storage holds one draft a
// session for every window, the last written; another window emptying or sending its own must not take this
// window's from its box when the box is shown again. Only what is written here is kept, never what was read.
const writtenHere = new Map<string, string>()
let watchingOthers = false

/**
 * Whether `now` is `own` written on: a few letters added or taken away where the box had them, as when a
 * window goes on with words it read. Words typed anew in an empty box are not.
 */
function wentOnFrom(own: string, now: string): boolean {
  let start = 0
  while (start < own.length && start < now.length && own[start] === now[start]) start++
  let end = 0
  while (end < own.length - start && end < now.length - start && own[own.length - 1 - end] === now[now.length - 1 - end]) end++
  return start + end >= Math.max(1, own.length - 1)
}

/**
 * Another window changed the very words this window wrote (it had read them from the storage): it emptied or
 * sent them, or it went on writing them. They are that window's now, and this one shows the storage again.
 * Words of its own that it emptied, or wrote in an empty box, leave this window's alone.
 */
function otherWindowChanged(e: StorageEvent): void {
  if (e.key !== DRAFTS_KEY && e.key !== null) return
  const read = (value: string | null): Record<string, unknown> => {
    try {
      const parsed = value ? JSON.parse(value) : {}
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  const was = read(e.oldValue)
  const now = read(e.newValue)
  for (const [id, own] of writtenHere) {
    if (was[id] !== own) continue
    const next = now[id]
    if (typeof next !== 'string' || wentOnFrom(own, next)) writtenHere.delete(id)
  }
}

export function draftText(sessionId: string): string {
  const own = writtenHere.get(sessionId)
  if (own !== undefined) return own
  const text = readDrafts()[sessionId]
  return typeof text === 'string' ? text : ''
}

// What is being written over a sent message ([Edit message]), kept while its chat is off the page and for a
// window the session moves to. Kept with what the message said, so that it is never put on another one.
// Cancel and send let it go; only the latest few are held, as a message that has gone leaves its own behind.
const EDITS_KEY = 'oyakata.chatEdits'
const EDITS_KEPT = 20
// Those the storage did not take: kept for this window only.
const unsavedEdits = new Map<string, [was: string, text: string]>()

function readEdits(): Record<string, [was: string, text: string]> {
  const parsed = loadJson(EDITS_KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, [string, string]>) : {}
}

export interface SentEdits {
  get(messageId: string, was: string): string | undefined
  set(messageId: string, was: string, text: string): void
  /** With `only`, let go only while those are the words kept: another window may have written its own since. */
  delete(messageId: string, only?: string): void
}

/** The edits of one conversation's sent messages. */
export function sentEdits(sessionId: string, conversationId: string | undefined): SentEdits {
  const key = (messageId: string) => `${sessionId} ${conversationId} ${messageId}`
  const write = (id: string, edit?: [string, string]) => {
    const kept = readEdits()
    delete kept[id]
    if (edit) kept[id] = edit
    for (const old of Object.keys(kept).slice(0, -EDITS_KEPT)) delete kept[old]
    saveJson(EDITS_KEY, kept)
    if (edit && readEdits()[id]?.[1] !== edit[1]) unsavedEdits.set(id, edit)
    else unsavedEdits.delete(id)
  }
  return {
    get: (messageId, was) => {
      const edit = unsavedEdits.get(key(messageId)) ?? readEdits()[key(messageId)]
      return edit?.[0] === was ? edit[1] : undefined
    },
    set: (messageId, was, text) => write(key(messageId), [was, text]),
    delete: (messageId, only) => {
      const id = key(messageId)
      if (only === undefined || (unsavedEdits.get(id) ?? readEdits()[id])?.[1] === only) write(id)
    },
  }
}

/** Every session's draft and what it replies to are let go: the phone's page leaves the computer they were for. */
export function forgetChatDrafts(): void {
  saveItem(DRAFTS_KEY, null)
  saveItem(REPLIES_KEY, null)
  saveItem(ITEM_REPLIES_KEY, null)
  saveItem(EDITS_KEY, null)
  unsavedReplies.clear()
  unsavedEdits.clear()
  draftCarets.clear()
  writtenHere.clear()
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

/** A draft without one of the messages put in it, each apart by a blank line; null when it is not there as it was. */
export function withoutMessage(draft: string, message: string): string | null {
  const text = message.trim()
  const all = draft.trim()
  if (!text) return null
  if (all === text) return ''
  if (all.startsWith(`${text}\n\n`)) return all.slice(text.length).trimStart()
  if (all.endsWith(`\n\n${text}`)) return all.slice(0, -text.length).trimEnd()
  const at = all.indexOf(`\n\n${text}\n\n`)
  return at < 0 ? null : `${all.slice(0, at)}${all.slice(at + text.length + 2)}`
}

/** Puts messages that were never sent in front of a session's draft, a blank line between each, for the person to read over. */
export function addBeforeChatDraft(sessionId: string, texts: readonly string[]): void {
  const now = draftText(sessionId)
  saveDraftText(sessionId, [...texts, ...(now.trim() ? [now] : [])].join('\n\n'))
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, wordsOnly: true } }))
}

/** A message given back to the box had gone after all: taken out of it again, unless it was changed since. */
export function takeSentFromDraft(sessionId: string, text: string): void {
  const left = withoutMessage(draftText(sessionId), text)
  if (left === null) return
  saveDraftText(sessionId, left)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, wordsOnly: true, sent: true } }))
}

/** Adds a file and line reference at the draft's last caret, keeping the rest of the draft. */
export function insertChatReference(sessionId: string, reference: string): void {
  const text = draftText(sessionId)
  const at = Math.min(draftCarets.get(sessionId) ?? text.length, text.length)
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const tail = after && !/^\s/.test(after) && !/\s$/.test(reference) ? ' ' : ''
  const inserted = before + lead + reference + tail
  const caret = inserted.length
  saveDraftText(sessionId, inserted + after)
  draftCarets.set(sessionId, caret)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, caret } }))
}

export function saveDraftText(sessionId: string, text: string): void {
  if (!text.trim()) draftCarets.delete(sessionId)
  if (text.trim()) writtenHere.set(sessionId, text)
  else writtenHere.delete(sessionId)
  if (!watchingOthers && text.trim()) {
    watchingOthers = true
    globalThis.addEventListener?.('storage', otherWindowChanged)
  }
  const drafts = readDrafts()
  if (text.trim()) drafts[sessionId] = text
  else delete drafts[sessionId]
  // Storage can be full or unavailable; the draft then lasts only while the box is shown.
  saveJson(DRAFTS_KEY, drafts)
}
