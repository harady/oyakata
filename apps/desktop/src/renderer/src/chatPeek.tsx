// What a chat shows while its scrollbar's thumb is held: the conversation at the thumb's place,
// drawn over the list. The list itself is left as it was, so it stays as tall and is scrolled by
// nothing but the thumb, which never leaves the pointer; and what is drawn over it does not scroll
// with it, so no empty room passes between the rows of one place and those of the next.

import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { flushSync } from 'react-dom'
import type { ChatShown } from '@oyakata/core'
import { ShownBlock } from './chatBlocks'
import { isFaint } from './chatGlimpses'
import type { HeldPlaces, Place } from './chatPlaces'
import { currentLanguage } from './i18n'

interface Shown {
  rows: readonly { key: string; block: ChatShown }[]
  /** The list's end too, with what is below its rows. */
  end: boolean
}

export interface ChatPeekHandle {
  /** Draws these rows now, over a view this large; the element they are in, one child each. */
  draw(shown: Shown, view: { width: number; height: number }): HTMLElement | null
  /** Shows the list again. */
  clear(): void
}

/** `end`: what the list shows below its rows. */
export function ChatPeek(props: { ref: Ref<ChatPeekHandle>; end: ReactNode }) {
  const [shown, setShown] = useState<(Shown & { view: { width: number; height: number } }) | null>(null)
  const rows = useRef<HTMLDivElement>(null)
  useImperativeHandle(props.ref, () => ({
    draw: (next, view) => {
      flushSync(() => setShown({ ...next, view }))
      return rows.current
    },
    clear: () => setShown(null),
  }), [])
  if (!shown) return null
  return (
    <div className="chat-peek-dock">
      <div className="chat-peek" style={shown.view} aria-hidden="true">
        <div className="chat-peek-rows" ref={rows}>
          {shown.rows.map(({ key, block }) => <ShownBlock key={key} block={block} language={currentLanguage()} />)}
          {shown.end && props.end}
        </div>
      </div>
    </div>
  )
}

/** The first row on screen that the conversation has too, and how far down the view it starts. */
export interface PeekRow {
  key: string
  /** The piece it is in (see chatPlaces.ts). */
  piece: number
  top: number
}

/** More than the estimated rows are drawn on each side: most are then drawn once. */
const SPARE_PX = 60
/** Drawn again at most this often for one place, with more rows each time. */
const DRAWN_MOST = 6

/**
 * Draws the conversation at `place`, with that place `line` pixels down the view. `rowsOf` gives a
 * piece's rows (the last piece, the list's end, has none of its own), or undefined when they are
 * not here yet: nothing is drawn then, and what was shown stays. Gives what is on screen, or null.
 */
export function drawPlace(
  peek: ChatPeekHandle,
  places: HeldPlaces,
  place: Place,
  line: number,
  view: { width: number; height: number },
  rowsOf: (piece: number) => readonly ChatShown[] | undefined,
  keyOf: (block: ChatShown) => string,
): PeekRow[] | null {
  const last = places.pieces - 1
  if (!rowsOf(place.piece)) return null
  let from = place.piece
  let to = place.piece + 1
  /** Adds pieces above until `px` more are taken to be drawn; false with one not here. */
  const addAbove = (px: number): boolean => {
    for (let left = px; left > 0 && from > 0; ) {
      if (!rowsOf(from - 1)) return false
      left -= places.height(--from)
    }
    return true
  }
  const addBelow = (px: number): boolean => {
    for (let left = px; left > 0 && to <= last; ) {
      if (!rowsOf(to)) return false
      left -= places.height(to++)
    }
    return true
  }
  const height = places.height(place.piece)
  if (!addAbove(line - place.part * height + SPARE_PX) || !addBelow(view.height - line - (1 - place.part) * height + SPARE_PX)) return null
  for (let drawn = 0; ; drawn++) {
    const rows: { key: string; block: ChatShown; piece: number }[] = []
    let first = 0
    let after = 0
    for (let piece = from; piece < to; piece++) {
      if (piece === place.piece) first = rows.length
      for (const block of rowsOf(piece) ?? []) rows.push({ key: keyOf(block), block, piece })
      if (piece === place.piece) after = rows.length
    }
    const box = peek.draw({ rows, end: to > last }, view)
    if (!box) return null
    // The place's piece, from its first row to the one after it (the gap between included).
    const topOf = (row: number) => (box.children[row] as HTMLElement | undefined)?.offsetTop ?? box.offsetHeight
    const pieceTop = topOf(first)
    const pieceHeight = (place.piece === last ? box.offsetHeight : topOf(after)) - pieceTop
    const top = line - place.part * pieceHeight - place.beyond - pieceTop
    const short = topOf(0) + top
    const under = view.height - (top + box.offsetHeight)
    const more = drawn < DRAWN_MOST && ((short > 0 && from > 0 && addAbove(short + SPARE_PX)) || (under > 0 && to <= last && addBelow(under + SPARE_PX)))
    if (more) continue
    box.style.transform = `translateY(${Math.round(top)}px)`
    return rows.flatMap(({ key, block, piece }, i) => {
      const row = box.children[i] as HTMLElement | undefined
      if (!row || isFaint(block)) return []
      const at = row.offsetTop + Math.round(top)
      return at + row.offsetHeight > 0 && at < view.height ? [{ key, piece, top: at }] : []
    })
  }
}
