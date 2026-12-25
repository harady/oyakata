// A chat's conversation as read from the agent's own conversation file: followed while the chat
// is shown, kept a while after it is hidden, and read from its end, in parts, or whole.
import { useEffect, useSyncExternalStore } from 'react'
import { clearedNotice, reduceChat, shedToolDetail, shownConversation, type ChatItem, type CodexChatTurn, type Session } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline'
import { Glimpses } from './chatGlimpses'
import { createListeners, type Listeners } from './listeners'

/**
 * A session's conversation as read so far, and where in its file the reading got to. Kept while
 * its chat is hidden (another tab in front, another workbench); its file is not followed then.
 * Brought back, the chat is there at once, as it was, and only what was written since is read,
 * rather than the whole file again, which for a long conversation (or one holding images, a few
 * megabytes a line) takes a poll or more of the file per few megabytes. One chat shown in two
 * panes shares it. The ones hidden longest are let go beyond KEEP_HIDDEN.
 */
interface Conversation {
  /** The session, its agent and its conversation's ID: a new conversation is read anew. */
  key: string
  sessionId: string
  vendor: Session['vendor']
  vendorSessionId: string | undefined
  view: ConversationView
  /** Where in the file the reading got to (the end of the last whole line read). */
  at: number
  /**
   * Where in the file the items start: a long conversation is read from its end, and what comes
   * before is read when the chat is scrolled up to it (readEarlier). 0 once all is in.
   */
  before: number
  /**
   * Where in the file the items end, when they are a part of it away from its end that the chat
   * went to (a match its find found there, see readPart); the file is not followed then. Null when
   * the items run to the end of the file, and it is followed.
   */
  after: number | null
  /** Where in the file the part being gone to is (see readPart); null when none is. */
  partAt: number | null
  /** An outline of the file is being asked for (see askOutline). */
  outlining: boolean
  /** What the turns not read show first and last, for its scrollbar to be dragged through them. */
  glimpses: Glimpses
  listeners: Listeners
  /** Chats showing it now. */
  shown: number
  hiddenSince: number
  /** Stops following the file, while shown; null when it is not followed. */
  stop: (() => void) | null
  /** Items before this were kept short already (see keepShort). */
  shortUpTo: number
  /** Calls read again in full when opened, kept so from then on. */
  opened: Set<string>
  codexTurn: CodexChatTurn
}
interface ConversationView {
  items: ChatItem[]
  loaded: boolean
  /** Where in the file the items start and end (see Conversation). */
  before: number
  after: number | null
  /** A part of the file being read: before the items, after them, or elsewhere (in their place). */
  reading?: 'earlier' | 'later' | 'part'
  /** How long the parts not read would be, turn by turn (see askOutline). */
  outline?: ChatOutline
  /** The part gone to last (see readPart): where, and what its line shows first (`kind:id`). */
  landed?: { at: number; key?: string }
}
const conversations = new Map<string, Conversation>()
/**
 * The newest items of a conversation keep their tool calls whole; older calls are kept short
 * (shedToolDetail: the start of a result, no edit lines), the rest read again when opened. A long
 * conversation held hundreds of megabytes of results the page shows only when a call is opened.
 */
const KEEP_WHOLE = 300
/**
 * Calls are kept short this many items at a time. Changing an older item makes the chat work out
 * the whole conversation again (shownConversation keeps the older turns only while they are as
 * they were): done for each line added, that doubled the page's work while an agent wrote.
 */
const SHORT_BATCH = 500

/** Keeps the calls that have become old short, once enough have; only what has become old since the last time is looked at. */
function keepShort(c: Conversation, items: ChatItem[]): void {
  const end = items.length - KEEP_WHOLE
  if (end - c.shortUpTo < SHORT_BATCH) return
  for (let i = c.shortUpTo; i < end; i++) {
    const item = items[i]!
    if (item.kind === 'tool' && !c.opened.has(item.id)) items[i] = shedToolDetail(item)
  }
  c.shortUpTo = Math.max(c.shortUpTo, end)
}

/** At most this many calls read again in full are kept so. */
const OPENED_MAX = 300

/** Reads calls kept short again in full, from the conversation's file, and puts them back. */
export async function readWhole(c: Conversation, toolIds: readonly string[]): Promise<void> {
  // One opened before is read again if it is short now: the conversation was read anew since, or the
  // answer did not come (a phone out of reach).
  const short = new Set(c.view.items.flatMap((i) => (i.kind === 'tool' && i.cut ? [i.id] : [])))
  const ids = toolIds.filter((id) => !c.opened.has(id) || short.has(id))
  if (!ids.length || !c.vendorSessionId) return
  for (const id of ids) c.opened.add(id)
  // Kept for the calls opened most recently.
  for (const id of c.opened) {
    if (c.opened.size <= OPENED_MAX) break
    c.opened.delete(id)
  }
  const entries = await window.oyakata.readToolDetail(c.vendor, c.vendorSessionId, ids)
  const calls = new Map(entries.flatMap((e) => (e.kind === 'tool' ? [[e.id, e] as const] : [])))
  if (!calls.size || conversations.get(c.sessionId) !== c) return
  const items = [...c.view.items]
  let changed = false
  items.forEach((item, i) => {
    const call = item.kind === 'tool' ? calls.get(item.id) : undefined
    if (!call || item.kind !== 'tool' || !item.cut) return
    // The call as read, with its result; what was added to it since (answers) is kept.
    const whole = reduceChat([call], entries.filter((e) => e.kind === 'tool-result' && e.toolId === item.id))[0]
    if (whole?.kind !== 'tool') return
    const { cut: _short, ...kept } = { ...item, ...whole }
    items[i] = kept
    changed = true
  })
  if (!changed) return
  c.view = { ...c.view, items }
  c.listeners.tell()
}

/** How long a conversation asked for as its chat is drawn is followed, should the chat not be shown (see useConversation). */
const SHOWN_EARLY_MS = 3000

/** Conversations kept while no chat shows them. */
const KEEP_HIDDEN = 8

/**
 * The chat of a cleared session until its new conversation is known: the /clear, and a line saying
 * the context was cleared. The new conversation starts with the same two (see core/chat.ts). The old
 * one stays in the history.
 */
function clearedView(at: number): ConversationView {
  const id = `cleared:${at}`
  return { items: [{ kind: 'user', id, text: '/clear', images: [], at }, clearedNotice(`${id}:cleared`)], loaded: true, before: 0, after: null }
}

export function conversationFor(session: Session): Conversation {
  const vendorSessionId = session.vendorSessionId
  const key = `${session.id}\n${session.vendor}\n${vendorSessionId ?? ''}\n${session.clearedAt ?? ''}`
  const old = conversations.get(session.id)
  if (old?.key === key) return old
  old?.stop?.()
  // A new session has no conversation until its first message; its ID comes with that.
  const c: Conversation = {
    key,
    sessionId: session.id,
    vendor: session.vendor,
    vendorSessionId,
    view: { items: [], loaded: !vendorSessionId, before: 0, after: null },
    at: 0,
    before: 0,
    after: null,
    partAt: null,
    outlining: false,
    glimpses: new Glimpses((turns) => (vendorSessionId ? window.oyakata.glimpseChat(session.vendor, vendorSessionId, turns) : Promise.resolve(null))),
    listeners: createListeners(),
    shown: 0,
    hiddenSince: 0,
    stop: null,
    shortUpTo: 0,
    opened: new Set(),
    codexTurn: { firstUserIn: null },
  }
  if (session.clearedAt) {
    c.stop = () => {}
    c.view = clearedView(session.clearedAt)
  }
  conversations.set(session.id, c)
  return c
}

function changed(c: Conversation): void {
  c.listeners.tell()
}

/**
 * Asks for an outline of a long conversation the chat has read only part of, so that the parts not
 * read take about the room they would (see shared/chatOutline.ts). Asked again, it is read on from
 * where it got to, for what was written since.
 */
function askOutline(c: Conversation): void {
  if (c.outlining || !c.vendorSessionId) return
  c.outlining = true
  void window.oyakata.outlineChat(c.vendor, c.vendorSessionId).catch(() => null).then((outline) => {
    c.outlining = false
    if (!outline || conversations.get(c.sessionId) !== c) return
    c.view = { ...c.view, outline }
    changed(c)
  })
}

/**
 * Follows the conversation's file from where its reading got to (the first time, from its start,
 * or the end of a long one: what comes before is read when the chat is scrolled up to it). Not
 * while the chat shows a part away from its end (see readPart).
 */
function follow(c: Conversation): void {
  if (c.stop || !c.vendorSessionId || c.after !== null) return
  const off = window.oyakata.onChatEntries((id, entries, reset, at, caughtUp, before) => {
    if (id !== c.sessionId) return
    c.at = at
    if (reset) {
      c.shortUpTo = 0
      c.codexTurn.firstUserIn = null
      c.before = before ?? 0
      c.glimpses.clear()
    }
    const items = reduceChat(reset ? [] : c.view.items, entries, c.codexTurn)
    keepShort(c, items)
    // Loaded once read to the end: a long conversation read from its start comes oldest first, in
    // pieces, and is not shown (nor scrolled to where it was read) until it is all there.
    const done = caughtUp !== false
    // Read anew (reset): a part being read is for what was there before, and is dropped.
    if (reset) c.partAt = null
    c.view = { ...c.view, items, loaded: reset ? done : c.view.loaded || done, before: c.before, after: null, reading: reset ? undefined : c.view.reading }
    // Given only its end: how long what came before would be.
    if (reset && c.before > 0) askOutline(c)
    changed(c)
  })
  void window.oyakata.watchChat(c.sessionId, c.vendor, c.vendorSessionId, c.at, true)
  c.stop = () => {
    off()
    window.oyakata.unwatchChat(c.sessionId)
    c.stop = null
  }
}

/**
 * Reads the part of a long conversation before its items (it was read from its end) and puts it
 * before them, its calls kept short as the older ones are (see keepShort).
 */
export async function readEarlier(c: Conversation): Promise<void> {
  const before = c.before
  if (before <= 0 || c.view.reading || !c.vendorSessionId) return
  c.view = { ...c.view, reading: 'earlier' }
  changed(c)
  // Not read (gone, or the app could not): nothing more is asked for.
  const { entries, from } = await window.oyakata.readOlderChat(c.vendor, c.vendorSessionId, before).catch(() => ({ entries: [], from: 0 }))
  // Let go of, or read anew meanwhile (see follow), or gone elsewhere (readPart).
  if (conversations.get(c.sessionId) !== c || c.before !== before || c.view.reading !== 'earlier') return
  const known = new Set(c.view.items.map((i) => `${i.kind}:${i.id}`))
  const older = reduceChat([], entries, { firstUserIn: null }).flatMap((i) => {
    if (known.has(`${i.kind}:${i.id}`)) return []
    return [i.kind === 'tool' && !c.opened.has(i.id) ? shedToolDetail(i) : i]
  })
  c.before = from
  c.shortUpTo += older.length
  c.view = { ...c.view, items: [...older, ...c.view.items], before: from, reading: undefined }
  changed(c)
}

/**
 * Goes to a part of a long conversation away from its items (a match the chat's find found there):
 * a few megabytes around `at` (where a line starts) take their place, and the file is no longer
 * followed, until the chat reads on to its end (readLater) or goes back to it (readLatest). Before
 * and after the part, the rest is read as the chat is scrolled to it, as from the end.
 */
export async function readPart(c: Conversation, at: number): Promise<void> {
  if (!c.vendorSessionId || c.partAt === at || (at >= c.before && (c.after === null || at < c.after))) return
  c.partAt = at
  c.view = { ...c.view, reading: 'part' }
  changed(c)
  const part = await window.oyakata.readChatPart(c.vendor, c.vendorSessionId, at).catch(() => null)
  // Gone elsewhere meanwhile, or back to the end.
  if (conversations.get(c.sessionId) !== c || c.partAt !== at) return
  c.partAt = null
  if (!part?.entries.length) {
    c.view = { ...c.view, reading: undefined }
    changed(c)
    return
  }
  c.stop?.()
  c.shortUpTo = 0
  c.codexTurn.firstUserIn = null
  const items = reduceChat([], part.entries, c.codexTurn)
  keepShort(c, items)
  c.before = part.from
  c.at = part.to
  c.after = part.end ? null : part.to
  c.view = { items, loaded: true, before: c.before, after: c.after, outline: c.view.outline, landed: { at, key: part.landing } }
  // It runs to the end: followed from there, as before.
  if (c.shown > 0) follow(c)
  // How long what comes before and after it would be (read on, for what was written since).
  askOutline(c)
  changed(c)
}

/** A part on its way at `at` (see readPart) is not gone to after all. */
export function dropPart(c: Conversation, at: number): void {
  if (c.partAt !== at) return
  c.partAt = null
  c.view = { ...c.view, reading: undefined }
  changed(c)
}

/** Reads on from the end of a part the chat went to (see readPart), towards the end of the file. */
export async function readLater(c: Conversation): Promise<void> {
  const after = c.after
  if (after === null || c.view.reading || !c.vendorSessionId) return
  c.view = { ...c.view, reading: 'later' }
  changed(c)
  const part = await window.oyakata.readChatPart(c.vendor, c.vendorSessionId, after, true).catch(() => null)
  if (conversations.get(c.sessionId) !== c || c.after !== after || c.view.reading !== 'later') return
  // Not there, or shorter than the part now (replaced): to its end, read anew (asked again, it would be again).
  if (!part) {
    c.view = { ...c.view, reading: undefined }
    readLatest(c)
    return
  }
  const items = reduceChat(c.view.items, part.entries, c.codexTurn)
  keepShort(c, items)
  c.at = part.to
  c.after = part.end ? null : part.to
  c.view = { ...c.view, items, after: c.after, reading: undefined }
  if (c.shown > 0) follow(c)
  changed(c)
}

/** Back to the end of the conversation from a part the chat went to (readPart): read from its end again, and followed. */
export function readLatest(c: Conversation): void {
  if (c.after === null) {
    // Still at the end: a part on its way is not gone to.
    if (c.view.reading !== 'part') return
    c.partAt = null
    c.view = { ...c.view, reading: undefined }
    changed(c)
    return
  }
  c.partAt = null
  c.after = null
  c.before = 0
  c.at = 0
  c.shortUpTo = 0
  c.codexTurn.firstUserIn = null
  c.view = { items: [], loaded: false, before: 0, after: null, outline: c.view.outline }
  if (c.shown > 0) follow(c)
  changed(c)
}

/** Lets go of the conversations hidden longest, beyond the ones kept. */
function trimConversations(): void {
  const hidden = [...conversations.values()].filter((c) => c.shown === 0).sort((a, b) => b.hiddenSince - a.hiddenSince)
  for (const c of hidden.slice(KEEP_HIDDEN)) conversations.delete(c.sessionId)
}

function show(c: Conversation): () => void {
  c.shown++
  // Kept while it is shown. Made (or kept) as this chat was drawn, it was not shown yet when
  // another chat hidden meanwhile let go of the conversations hidden longest (trimConversations),
  // and may have been let go of with them: the next draw would make it again, read from its
  // start, and let go of it again, over and over.
  if (!conversations.has(c.sessionId)) conversations.set(c.sessionId, c)
  follow(c)
  return () => {
    c.shown--
    if (c.shown > 0) return
    // Hidden: its file is no longer read, until it is shown again.
    c.stop?.()
    c.glimpses.clear()
    c.hiddenSince = Date.now()
    trimConversations()
  }
}

/** Follows the session's conversation file while the chat is shown; kept a while after (see Conversation). */
export function useConversation(session: Session): ConversationView {
  const c = conversationFor(session)
  // Asked for as the chat is first drawn, not once it is: the end of a long conversation takes its
  // reader a while, which then goes on while the rest of the pane is drawn. Let go of soon after,
  // should this draw never be shown; the chat's own show below keeps it.
  if (c.shown === 0) setTimeout(show(c), SHOWN_EARLY_MS)
  useEffect(() => show(c), [c])
  return useSyncExternalStore(c.listeners.subscribe, () => c.view)
}

/** What the end of a session's conversation has now, with no chat open on it, and whether there is more before it; null when it could not be read within `ms`. */
export async function readConversationEnd(session: Session, ms: number): Promise<{ items: readonly ChatItem[]; more: boolean } | null> {
  const c = conversationFor(session)
  const hide = show(c)
  try {
    if (!c.view.loaded)
      await new Promise<void>((done) => {
        const timer = setTimeout(over, ms)
        const off = c.listeners.subscribe(() => c.view.loaded && over())
        function over() {
          clearTimeout(timer)
          off()
          done()
        }
      })
    return c.view.loaded ? { items: c.view.items, more: c.view.before > 0 } : null
  } finally {
    hide()
  }
}
