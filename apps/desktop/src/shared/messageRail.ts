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
  /** Its row in the chat; -1 when that part of the conversation is not read. */
  index: number
  /** Where its line starts in the file, for one not read. */
  at?: number
}

/**
 * The person's messages of a chat in three runs: of the part not read before the loaded one, of the
 * loaded one and of the part not read after it. The parts not read can hold thousands, so no item is
 * kept for each of them: only where they are in the outline, from which one is made when asked for.
 */
export interface RailList {
  outline?: ChatOutline
  /** The turns of the outline with a message of the person's, in order. */
  own: Int32Array
  /** How many of them are before the loaded part. */
  earlier: number
  loaded: readonly RailItem[]
  /** The first of them after the loaded part; own.length when there is none. */
  later: number
}

export const railLength = ({ own, earlier, loaded, later }: RailList): number => earlier + loaded.length + own.length - later

/** The message at `i` of them all, `i` within railLength. */
export function railItem({ outline, own, earlier, loaded, later }: RailList, i: number): RailItem {
  if (i >= earlier && i - earlier < loaded.length) return loaded[i - earlier]!
  const turn = own[i < earlier ? i : later + i - earlier - loaded.length]!
  const at = outline!.at[turn]!
  return { key: `at:${at}`, text: outline!.askHead[turn]!, index: -1, at }
}

/** A message as the open list shows it, with the start of its answer where the chat has it. */
export type RailRow = RailItem & { reply?: string }

/** All of them as the list shows them. Made when it is open: nothing else shows the answers. */
export function railRows(list: RailList, blocks: readonly ChatShown[]): RailRow[] {
  return Array.from({ length: railLength(list) }, (_, i) => {
    const item = railItem(list, i)
    let reply: string | undefined
    for (let index = item.index + 1; item.index >= 0 && index < blocks.length; index++) {
      const block = blocks[index]!
      if (block.kind === 'user') break
      if (block.kind === 'text') reply = block.text
    }
    return reply === undefined ? item : { ...item, reply: reply.slice(0, HEAD) }
  })
}

/**
 * Makes the list of the person's messages of a chat, again and again as its conversation grows.
 * The outline is gone through only when it changes. Of the loaded part, only what follows the first
 * block that is not the one it was is looked at.
 */
export function railReader(): (blocks: readonly ChatShown[], outline: ChatOutline | undefined, before: number, after: number | null) => RailList {
  const heads = new WeakMap<ChatShown, string | null>()
  let outlined: ChatOutline | undefined
  let own = new Int32Array(0)
  let seen: readonly ChatShown[] = []
  const loaded: RailItem[] = []

  const turnsOfTheirs = (outline: ChatOutline | undefined) => {
    const turns: number[] = []
    outline?.askHead.forEach((text, turn) => {
      if (text !== null) turns.push(turn)
    })
    return Int32Array.from(turns)
  }
  /** How many of their turns start before `at`. */
  const countBefore = (at: number) => {
    let low = 0
    let high = own.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (outlined!.at[own[mid]!]! < at) low = mid + 1
      else high = mid
    }
    return low
  }
  const read = (blocks: readonly ChatShown[]) => {
    let same = 0
    while (same < seen.length && same < blocks.length && seen[same] === blocks[same]) same++
    seen = blocks
    let keep = loaded.length
    while (keep > 0 && loaded[keep - 1]!.index >= same) keep--
    loaded.length = keep
    for (let index = same; index < blocks.length; index++) {
      const block = blocks[index]!
      if (block.kind !== 'user') continue
      let text = heads.get(block)
      if (text === undefined) heads.set(block, (text = ownMessage(block.text)))
      if (text !== null) loaded.push({ key: `user:${block.id}`, text, index })
    }
  }
  return (blocks, outline, before, after) => {
    if (outlined !== outline) {
      outlined = outline
      own = turnsOfTheirs(outline)
    }
    read(blocks)
    return { outline, own, earlier: countBefore(before), loaded, later: after === null ? own.length : countBefore(after) }
  }
}

/** What the marks are made from. */
export interface RailSource {
  blocks: readonly ChatShown[]
  outline: ChatOutline | undefined
  before: number
  after: number | null
}

/**
 * Whether a conversation that changed leaves the person's messages where they were: only rows that are
 * not theirs added at the end or changed, none moved, and the same parts read. Then the marks need
 * not be made again.
 */
export function railStill(was: RailSource, now: RailSource): boolean {
  if (was.outline !== now.outline || was.before !== now.before || was.after !== now.after) return false
  const a = was.blocks
  const b = now.blocks
  if (a === b) return true
  if (b.length < a.length) return false
  for (let i = 0; i < b.length; i++) {
    if (i < a.length && a[i] === b[i]) continue
    if (b[i]!.kind === 'user' || (i < a.length && a[i]!.kind === 'user')) return false
  }
  return true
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
