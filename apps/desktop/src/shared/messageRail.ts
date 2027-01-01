// The marks beside a chat, one for each message the person sent: which of the conversation's
// messages are theirs, what the list of them shows, and how the marks fit a short pane.

import { parseHandoff, parseItemAnswerMessage, parseSessionMail, picturesByPath, withoutLines, type ChatShown } from '@oyakata/core'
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
/** How much of what a message quotes the list keeps, to be found by the filter. */
const QUOTE_HEAD = 120
/** Between a message's own words and what it quotes, in what the list keeps (see ownMessage). */
const QUOTED = '\u001f'

/** What the list shows of a message the person wrote; null for one another session or the app sent. */
export function ownMessage(text: string): string | null {
  // Pictures sent by their paths are no words, as in the message (none is read for this): one with nothing else is listed as a picture is.
  const said = withoutLines(text, picturesByPath(text).map((picture) => picture.line)).trim()
  if (said.startsWith('[Oyakata:') || said.startsWith('/rename ') || parseSessionMail(text) || parseHandoff(text)) return null
  // An answer given in Your turn is listed by what was answered, not by the words that tell the agent of it.
  const answered = parseItemAnswerMessage(said)
  if (answered) return oneLine(answered.answer, HEAD)
  // A message that quotes ("> ") is listed by the words of the person's own that follow, and keeps
  // what it quotes after them for the filter. One that is only a quote is listed as it is.
  const lines = said.replace(/\r\n?/g, '\n').split('\n')
  const own = oneLine(lines.filter((line) => !line.startsWith('>')).join('\n'), HEAD)
  if (!own) return oneLine(said, HEAD)
  const quote = oneLine(lines.filter((line) => line.startsWith('>')).map((line) => line.replace(/^>\s?/, '')).join('\n'), QUOTE_HEAD)
  return quote ? own + QUOTED + quote : own
}

const oneLine = (text: string, most: number) => text.replace(/<\/?pasted_content[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most)

/** Of what the list keeps of a message (see ownMessage): the words shown, and what it quotes, if anything. */
export function ownWords(text: string): { said: string; quote: string } {
  const at = text.indexOf(QUOTED)
  return at < 0 ? { said: text, quote: '' } : { said: text.slice(0, at), quote: text.slice(at + 1) }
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

/** The starts of the person's questions in the outline (see ChatOutline.ownHeads), made only when asked for. */
export const headsOf = (outline: ChatOutline | undefined): string[] => outline?.ownHeads.split('\n') ?? []

/** The message at `i` of them all, `i` within railLength; `heads` from headsOf, when many are made. */
export function railItem({ outline, own, earlier, loaded, later }: RailList, i: number, heads?: readonly string[]): RailItem {
  if (i >= earlier && i - earlier < loaded.length) return loaded[i - earlier]!
  const k = i < earlier ? i : later + i - earlier - loaded.length
  const at = outline!.at[own[k]!]!
  return { key: `at:${at}`, text: (heads ?? headsOf(outline))[k]!, index: -1, at }
}

/** A message as the open list shows it, with the start of its answer where the chat has it. */
export type RailRow = RailItem & { reply?: string }

/** The message at `i` as the list shows it, with the start of its answer where the chat has it; `heads` from headsOf. */
export function railRow(list: RailList, blocks: readonly ChatShown[], i: number, heads: readonly string[]): RailRow {
  const item = railItem(list, i, heads)
  let reply: string | undefined
  for (let index = item.index + 1; item.index >= 0 && index < blocks.length; index++) {
    const block = blocks[index]!
    if (block.kind === 'user') break
    if (block.kind === 'text') reply = block.text
  }
  return reply === undefined ? item : { ...item, reply: reply.slice(0, HEAD) }
}

/** All of them as the list shows them. Made when it is open: nothing else shows the answers. */
export function railRows(list: RailList, blocks: readonly ChatShown[]): RailRow[] {
  const heads = headsOf(list.outline)
  return Array.from({ length: railLength(list) }, (_, i) => railRow(list, blocks, i, heads))
}

/**
 * Which of `count` messages is at `y` on marks `tall` high: in step with the marks, the first at the
 * top one and the last at the bottom one, and those between them in proportion.
 */
export function railIndexAt(y: number, tall: number, count: number, pad: number): number {
  const span = tall - pad * 2 - RAIL_MARK_PX
  const part = span > 0 ? (y - pad - RAIL_MARK_PX / 2) / span : 0
  return Math.max(0, Math.min(count - 1, Math.round(part * (count - 1))))
}

/** How many messages a turn of the wheel steps (one a notch of a mouse's wheel), down being later ones. */
export function wheelSteps(e: { deltaMode: number; deltaY: number; wheelDeltaY?: number }, page: number): number {
  if (e.deltaMode === 2) return Math.sign(e.deltaY) * page
  if (e.deltaMode === 1) return Math.sign(e.deltaY) * Math.max(1, Math.round(Math.abs(e.deltaY) / 3))
  const notches = Math.abs(e.wheelDeltaY ?? 0) / 120
  if (notches > 0 && Number.isInteger(notches)) return Math.sign(e.deltaY) * notches
  // A touchpad's small moves add up: about 100 pixels to a notch.
  return e.deltaY / 100
}

/**
 * Makes the list of the person's messages of a chat, again and again as its conversation grows.
 * The outline is gone through only when it changes. Of the loaded part, only what follows the first
 * block that is not the one it was is looked at. While only replies grow, the list given back is the
 * one given before, so that nothing made from it is made again.
 */
export function railReader(): (blocks: readonly ChatShown[], outline: ChatOutline | undefined, before: number, after: number | null) => RailList {
  // By the block's id: the blocks of the turn going on are made anew as it grows.
  const heads = new Map<string, { said: string; text: string | null }>()
  let outlined: ChatOutline | undefined
  let own = new Int32Array(0)
  let seen: readonly ChatShown[] = []
  let loaded: RailItem[] = []
  let last: RailList | undefined

  const turnsOfTheirs = (outline: ChatOutline | undefined) => Int32Array.from(outline?.ownTurns ?? [])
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
    const found: RailItem[] = []
    for (let index = same; index < blocks.length; index++) {
      const block = blocks[index]!
      if (block.kind !== 'user') continue
      let head = heads.get(block.id)
      const said = block.text
      if (!head || head.said !== said) {
        head = { said, text: ownMessage(said) }
        heads.set(block.id, head)
      }
      const at = keep + found.length
      const was = loaded[at]
      if (head.text !== null) found.push(was && was.key === `user:${block.id}` && was.text === head.text && was.index === index ? was : { key: `user:${block.id}`, text: head.text, index })
    }
    if (keep + found.length === loaded.length && found.every((item, i) => item === loaded[keep + i])) return
    loaded = [...loaded.slice(0, keep), ...found]
  }
  return (blocks, outline, before, after) => {
    if (outlined !== outline) {
      outlined = outline
      own = turnsOfTheirs(outline)
    }
    read(blocks)
    const earlier = countBefore(before)
    const later = after === null ? own.length : countBefore(after)
    if (last && last.outline === outline && last.own === own && last.loaded === loaded && last.earlier === earlier && last.later === later) return last
    return (last = { outline, own, earlier, loaded, later })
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
