// The marks beside a chat, one for each message the person sent: which of the conversation's
// messages are theirs, what the list of them shows, and how the marks fit a short pane.

import { parseHandoff, parseSessionMail } from '@oyakata/core'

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
