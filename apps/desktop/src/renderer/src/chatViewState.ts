// What each session's chat keeps beyond its page: where it was being read, which rows were open,
// and which transcript view it shows; kept by the main process while a page is folded.
import { useSyncExternalStore } from 'react'
import { runsChatOnly, type ChatItem, type Session, type TranscriptView } from '@oyakata/core'
import { conversationFor, useConversation } from './chatConversation'
import { openRows } from './chatOpenRows'

/**
 * Where each session's chat was, for when it is shown again (another workbench, another tab,
 * and back): following its end, or the block at the top of the view (which block, `key`, and
 * its place on the page, the page starting at `from`) and how far down it started.
 */
export const chatViews = new Map<string, { atEnd: boolean; from: number | null; index: number; top: number; key?: string }>()

export const CHAT_TO_END = 'oyakata-chat-to-end'

/** Shows a session's chat at its end: one on screen goes there, and one opened later starts there. */
export function showChatAtEnd(sessionId: string): void {
  chatViews.delete(sessionId)
  window.dispatchEvent(new CustomEvent(CHAT_TO_END, { detail: sessionId }))
}

/**
 * Where each chat was being read, and which rows were opened or closed, for a page that is folded
 * (the window closed to its icon a while): the main process keeps it, and gives it to the page that
 * loads after (restoreChatViews). What each message box holds is kept by the page's own storage.
 */
export function keptChatViews(): unknown {
  return { views: [...chatViews], open: [...openRows], transcriptViews: [...transcriptViews] }
}

export function restoreChatViews(kept: unknown): void {
  const k = kept as { views?: unknown; open?: unknown; transcriptViews?: unknown } | null
  if (!k || typeof k !== 'object') return
  if (Array.isArray(k.open)) for (const e of k.open) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'boolean' && !openRows.has(e[0])) openRows.set(e[0], e[1])
  if (Array.isArray(k.transcriptViews)) {
    for (const entry of k.transcriptViews) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === 'thinking' || entry[1] === 'verbose')) transcriptViews.set(entry[0], entry[1])
    }
  }
  if (!Array.isArray(k.views)) return
  for (const entry of k.views) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    const v = entry[1] as Record<string, unknown> | null
    if (!v || typeof v.atEnd !== 'boolean' || typeof v.index !== 'number' || typeof v.top !== 'number') continue
    if (v.from !== null && typeof v.from !== 'number') continue
    const key = typeof v.key === 'string' ? v.key : undefined
    if (!chatViews.has(entry[0])) chatViews.set(entry[0], { atEnd: v.atEnd, from: v.from as number | null, index: v.index, top: v.top, ...(key ? { key } : {}) })
  }
}

const transcriptViews = new Map<string, TranscriptView>()
const TRANSCRIPT_VIEW_CHANGED = 'oyakata-transcript-view-changed'

function onTranscriptViewChanged(onChange: () => void): () => void {
  window.addEventListener(TRANSCRIPT_VIEW_CHANGED, onChange)
  return () => window.removeEventListener(TRANSCRIPT_VIEW_CHANGED, onChange)
}

export function useTranscriptView(sessionId: string): TranscriptView {
  return useSyncExternalStore(onTranscriptViewChanged, () => transcriptViews.get(sessionId) ?? 'normal')
}

function setTranscriptView(sessionId: string, view: TranscriptView): void {
  if (view === 'normal') transcriptViews.delete(sessionId)
  else transcriptViews.set(sessionId, view)
  // Its thoughts are written out only while a view shows them.
  window.oyakata.streamShowThoughts?.(sessionId, view !== 'normal')
  window.dispatchEvent(new Event(TRANSCRIPT_VIEW_CHANGED))
}

/** A Claude chat's thoughts are written out once their view is chosen: it is offered before there are any. */
function availableTranscriptViews(session: Session, items: readonly ChatItem[]): readonly TranscriptView[] {
  return (session.vendor === 'claude' && runsChatOnly(session)) || items.some((item) => item.kind === 'thinking') ? ['normal', 'thinking', 'verbose'] : ['normal', 'verbose']
}

export function cycleTranscriptView(session: Session): void {
  const choices = availableTranscriptViews(session, conversationFor(session).view.items)
  const current = transcriptViews.get(session.id) ?? 'normal'
  setTranscriptView(session.id, choices[(choices.indexOf(current) + 1) % choices.length]!)
}

export function useTranscriptViewOptions(session: Session) {
  const { items } = useConversation(session)
  const view = useTranscriptView(session.id)
  return { view, choices: availableTranscriptViews(session, items), select: (choice: TranscriptView) => setTranscriptView(session.id, choice) }
}
