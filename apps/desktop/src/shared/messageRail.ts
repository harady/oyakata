// The marks beside a chat, one for each message the person sent: which of the conversation's
// messages are theirs, what the list of them shows, and how the marks fit a short pane.

import { parseHandoff, parseSessionMail, type ChatShown } from '@oyakata/core'
import type { ChatOutline } from './chatOutline'

/** Fewer messages than this and there is nothing to find. */
export const RAIL_MIN_MESSAGES = 3
/** A narrower pane has no room beside its text. */
export const RAIL_MIN_WIDTH = 512
/** The most marks drawn, however long the conversation. */
export const RAIL_MAX_MARKS = 30
export const RAIL_MARK_PX = 9
/** How much of a message the list keeps. */
const HEAD = 160

/** What the list shows of a message the person wrote; null for one another session or the app sent. */
export function ownMessage(text: string): string | null {
  const said = text.trim()
  if (said.startsWith('[Oyakata:') || said.startsWith('/rename ') || parseSessionMail(text) || parseHandoff(text)) return null
  return said.replace(/<\/?pasted_content[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, HEAD)
}

export interface RailItem {
  key: string
  text: string
  /** The start of the answer, where the chat has it. */
  reply?: string
  /** Its row in the chat; -1 when that part of the conversation is not read. */
  index: number
  /** Where its line starts in the file, for one not read. */
  at?: number
}

/**
 * Makes the list of the person's messages of a chat, again and again as its conversation grows.
 * The parts not read can hold thousands of messages, so their list is made again only when the
 * outline or the bounds of what is read change, and each loaded message is looked at once.
 */
export function railReader(): (blocks: readonly ChatShown[], outline: ChatOutline | undefined, before: number, after: number | null) => RailItem[] {
  const heads = new WeakMap<ChatShown, string | null>()
  let unread: { outline: ChatOutline | undefined; before: number; after: number | null; earlier: RailItem[]; later: RailItem[] } | undefined

  const between = (outline: ChatOutline | undefined, from: number, to: number) => {
    const items: RailItem[] = []
    outline?.at.forEach((at, i) => {
      const text = outline.askHead[i]
      if (at >= from && at < to && text !== null && text !== undefined) items.push({ key: `at:${at}`, text, index: -1, at })
    })
    return items
  }
  const loaded = (blocks: readonly ChatShown[]) => {
    const items: RailItem[] = []
    let last: RailItem | null = null
    blocks.forEach((block, index) => {
      if (block.kind === 'user') {
        let text = heads.get(block)
        if (text === undefined) heads.set(block, (text = ownMessage(block.text)))
        last = null
        if (text === null) return
        last = { key: `user:${block.id}`, text, index }
        items.push(last)
      } else if (block.kind === 'text' && last) last.reply = block.text.slice(0, HEAD)
    })
    return items
  }
  return (blocks, outline, before, after) => {
    if (!unread || unread.outline !== outline || unread.before !== before || unread.after !== after) {
      unread = { outline, before, after, earlier: between(outline, 0, before), later: after === null ? [] : between(outline, after, Infinity) }
    }
    return unread.earlier.concat(loaded(blocks), unread.later)
  }
}

/**
 * Which of `count` messages get a mark in a pane with room for `room`: all of them when they fit,
 * else evenly spaced ones from the first to the last, the one being read among them.
 */
export function railMarks(count: number, room: number, active: number): number[] {
  const marks = Math.max(2, Math.min(count, room, RAIL_MAX_MARKS))
  if (count <= marks) return Array.from({ length: count }, (_, i) => i)
  const out = Array.from({ length: marks }, (_, i) => Math.round((i * (count - 1)) / (marks - 1)))
  if (active > 0 && active < count - 1) out[Math.max(1, Math.min(marks - 2, Math.round((active * (marks - 1)) / (count - 1))))] = active
  return out
}
