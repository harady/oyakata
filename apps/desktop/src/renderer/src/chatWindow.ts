// Which rows of a chat's conversation are drawn, and where its view is kept as the conversation
// changes; reading more of a long conversation as the view nears what is not read yet.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject, type UIEvent } from 'react'
import { flushSync } from 'react-dom'
import type { ChatShown, Session } from '@oyakata/core'
import { turnAtHeight, turnFrom, turnTops, type ChatOutline } from '../../shared/chatOutline'
import { rangeOfChatMatch, rangesOfQuery, type ChatFindMatch } from './chatFind'
import { RowHeights, rowAtHeight, widthStep } from './chatHeights'
import { conversationFor, dropPart, readEarlier, readLater, readLatest, readPart, type useConversation } from './chatConversation'
import { EndGlide } from './chatEndGlide'
import { drawPlace, type ChatPeekHandle, type PeekRow } from './chatPeek'
import { HeldPlaces, lineAt } from './chatPlaces'
import { CHAT_TO_END, chatViews } from './chatViewState'
import { logPageProblem } from './pageProblems'

/**
 * Only the rows in view are drawn, and this many more on each side (rows, not pixels: they differ
 * too much in height and in the work of drawing them), so the browser lays out few however long
 * the conversation. The rows drawn move once fewer than CHAT_SLACK are left beyond the view on a side.
 */
const CHAT_OVERSCAN = 6
const CHAT_SLACK = 2
/** Following the end, how many of the last rows to draw (`px` of them, and CHAT_OVERSCAN more above). */
function endRowsFor(tops: Float64Array, px: number): number {
  const count = tops.length - 1
  return count - Math.max(0, rowAtHeight(tops, tops[count]! - px) - CHAT_OVERSCAN)
}
/** Text selected in the list: its rows are kept on the page, as the selection would go with them. */
function selectedIn(el: HTMLElement): boolean {
  const selection = document.getSelection()
  return !!selection && !selection.isCollapsed && selection.rangeCount > 0 && el.contains(selection.getRangeAt(0).commonAncestorContainer)
}
/** Scrolled up this close to the top of what is read of a long conversation, what came before is read. */
const EARLIER_AT_PX = 300
/** The top of the list find's bar covers: a match under it is not one on the screen. */
const FIND_BAR_PX = 44

/** The room the find bar takes at the top of the list: more where a narrow pane gives it two lines. */
function underFindBar(list: HTMLElement): number {
  const bar = list.parentElement?.querySelector(':scope > .terminal-search')
  return bar ? Math.max(FIND_BAR_PX, bar.getBoundingClientRect().bottom - list.getBoundingClientRect().top + 10) : FIND_BAR_PX
}
/**
 * Scrolled into a part of a long conversation not read, the part under the view is read this long
 * after, and again as the view goes on: waiting for the scrolling to rest left it blank for as
 * long as the scrollbar was dragged.
 */
const UNREAD_WAIT_MS = 50
/** The most room the parts not read take: a browser lays out no taller page than about 16 million pixels. */
const UNREAD_MAX_PX = 8_000_000
/** Following the end, glides (see chatEndGlide.ts) are left out where the person asks for less motion, and in a window not drawn. */
function glides(): boolean {
  return !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The rows drawn depend on their heights, and those on which are drawn: each drawing may ask for
 * another at once. A few settle it. Should it go on, rows are only added from SETTLING_PASSES on, at the
 * width already taken, which ends with the view covered; and at MOST_PASSES no more is asked for
 * until the next change. React gives up on the whole page after 50.
 */
const SETTLING_PASSES = 15
const MOST_PASSES = 30

/** The scrollbar is let go by then, with no frame drawn since (see onMouseDown). */
const LET_GO_WAIT_MS = 100
/**
 * What tells that the scrollbar is not held any more. Not every way a drag ends is told with the
 * button let go (the system may take the pointer away): whatever the person does next tells it too.
 * The page hears of nothing but the button while a thumb is dragged.
 */
const LET_GO_BY = ['mouseup', 'pointerup', 'pointercancel', 'mousedown', 'wheel', 'keydown', 'blur', 'visibilitychange'] as const

/** The conversation as the scrollbar's thumb was taken hold of (see chatPlaces.ts), in pieces: turns not read, the rows, turns not read, the list's end. */
interface HeldView {
  places: HeldPlaces
  outline: ChatOutline | undefined
  /** How many turns are before the rows, and the first of those after them. */
  turns: number
  later: number
  blocks: readonly ChatShown[]
  /** Where in the file the rows start. */
  before: number
}

/** The chat's column limit as the Chat width setting put it on the page (see appearance.ts); none at full width. */
export function columnLimit(): number | undefined {
  const set = document.documentElement.style.getPropertyValue('--chat-width')
  return set === '100%' ? Infinity : parseFloat(set) || undefined
}

/** A block's key on the page, which stays as other blocks come and go. */
export function blockKey(block: { kind: string; id: string }): string {
  return `${block.kind}:${block.id}`
}

/**
 * The rows of a chat's conversation that are drawn (those in view and CHAT_OVERSCAN more on each
 * side), and the view kept over them: following the end, or on the block being read as blocks come,
 * go and change height. The list's element is the hook's: `onScroll` goes on it, and `beforeRef`
 * and `afterRef` on the room the rows not drawn take above and below.
 */
export function useChatWindow(props: {
  session: Session
  /** The conversation as shown, all of it: only the rows near the view are drawn. */
  blocks: readonly ChatShown[]
  conversation: Pick<ReturnType<typeof useConversation>, 'loaded' | 'before' | 'after' | 'reading' | 'outline' | 'landed'>
  /** Nothing to show yet: the list says so, and has no rows. */
  showEmpty: boolean
  /** What is drawn below the rows (a reply coming in, messages sent, the working row): as it changes, the view keeps to the end, or to the block being read. */
  below: readonly unknown[]
  /** Find's match to show, and the one the chat was last taken to (forgotten as Find closes). */
  searchMatch: ChatFindMatch | null
  matchShown: RefObject<string | null>
  /** A reply is being written: the end is followed, whatever is opened. */
  replying: boolean
}) {
  const { session, blocks, showEmpty, searchMatch, matchShown, replying } = props
  const { loaded, before, after, reading: readingFile, outline, landed } = props.conversation
  // There is more of the conversation before the items, or after them (a part away from its end).
  const earlier = before > 0
  const later = after !== null
  const listRef = useRef<HTMLDivElement>(null)
  const beforeRef = useRef<HTMLDivElement>(null)
  const afterRef = useRef<HTMLDivElement>(null)
  // Following the end: new messages scroll into view. Scrolled up to read, the view stays where
  // it is (see `reading`), and a button brings it back.
  const remembered = chatViews.get(session.id)
  const stick = useRef(remembered?.atEnd ?? true)
  const [atEnd, setAtEnd] = useState(remembered?.atEnd ?? true)
  // While reading above, the rows drawn (see fitWindow). Null while following the end: the last
  // `endRows` of them, or until the view is laid out, as many as are estimated to fill it twice.
  const [range, setRange] = useState<{ start: number; end: number } | null>(null)
  const [endRows, setEndRows] = useState<number | null>(null)
  // Each row's height, measured once drawn (see chatHeights.ts), and the list's width they are for.
  const [heights] = useState(() => new RowHeights())
  const [listWidth, setListWidth] = useState(0)
  /** The column's limit the estimates were made for (see columnLimit). */
  const [column, setColumn] = useState<number>()
  // How many times the list was drawn in a row, each drawing asking for the next (see SETTLING_PASSES),
  // and what the last of them were: the row they started and ended at, the list's width and its scroll.
  const passes = useRef<{ count: number; last: string[] }>({ count: 0, last: [] })
  const jump = useRef<{ index: number; inset: number | null } | null>(null)
  // While reading above: the blocks in view and how far down each starts, so the view keeps to
  // them when blocks above change (older ones come in, a turn's steps fold up into one row).
  const reading = useRef<{ el: HTMLElement; top: number }[]>([])
  // Where the view was last put or seen: only a move up from there stops it following the end.
  const lastTop = useRef(0)
  // Scrolled into a part of a long conversation not read (see goToUnread): the turn there, and how
  // far into it the view was, to put the view there once that part is read.
  const landing = useRef<{ at: number; inset: number } | null>(null)
  const goingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (goingTimer.current) clearTimeout(goingTimer.current)
  }, [])
  // The scrollbar held with the mouse (see onMouseDown): the list is the pointer's then. The app
  // scrolls it nowhere, and keeps it as tall as it was (see keepHeight): the thumb would leave the
  // pointer behind, put elsewhere, or as the browser drops a move after each change of height. The
  // conversation at the thumb's place is drawn over it instead (see showPlace), and the list is
  // taken there once the thumb is let go (see letGo).
  const heldHeight = useRef(0)
  const heldPadding = useRef(0)
  const held = useRef<(() => void) | null>(null)
  const heldView = useRef<HeldView | null>(null)
  const peekRef = useRef<ChatPeekHandle>(null)
  // The rows drawn over the list that are on screen; null while the list itself is seen.
  const peeked = useRef<PeekRow[] | null>(null)
  // What the thumb's place shows was not here yet: what was drawn before stays until it is.
  const missed = useRef(false)
  const closePeek = () => {
    peeked.current = null
    missed.current = false
    peekRef.current?.clear()
  }
  const [letGoes, setLetGoes] = useState(0)
  useEffect(() => () => held.current?.(), [])
  // Following the end as a reply comes in: a few lines more are glided to (see chatEndGlide.ts).
  const [endGlide] = useState(() => new EndGlide(
    { request: (step) => requestAnimationFrame(step), cancel: (id) => cancelAnimationFrame(id), now: () => performance.now() },
    () => stick.current && !held.current,
    (top) => { lastTop.current = top },
  ))
  useEffect(() => () => endGlide.stop(), [endGlide])
  const followLatest = () => {
    // From a part away from the end (see readPart): the end is read again. What the thumb showed there
    // stays over the list until it is here.
    if (after === null) closePeek()
    readLatest(conversationFor(session))
    stick.current = true
    reading.current = []
    jump.current = null
    landing.current = null
    chatViews.set(session.id, { atEnd: true, from: null, index: -1, top: 0 })
    setAtEnd(true)
    setRange(null)
    setEndRows(null)
    const el = listRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
    }
  }
  // Asked to show the end of this chat, as when a note that its turn is over is tapped.
  const toEnd = useRef(followLatest)
  toEnd.current = followLatest
  useEffect(() => {
    const asked = (e: Event) => { if ((e as CustomEvent).detail === session.id) toEnd.current() }
    window.addEventListener(CHAT_TO_END, asked)
    return () => window.removeEventListener(CHAT_TO_END, asked)
  }, [session.id])
  // Older blocks came in before the first ones (readEarlier): the page moves down with the blocks
  // being read, so they stay on it, and in view (see keepView). Done as it is drawn: drawn first
  // with the page where it was, they would leave it, and the view would land on the older ones.
  const firstKeys = blocks.slice(0, 5).map(blockKey)
  const [drawnFirst, setDrawnFirst] = useState(firstKeys)
  if (firstKeys.join('\n') !== drawnFirst.join('\n')) {
    setDrawnFirst(firstKeys)
    const moved = drawnFirst.map((key, i) => blocks.findIndex((b) => blockKey(b) === key) - i).find((d) => d >= 0) ?? 0
    if (range && moved > 0) setRange({ start: range.start + moved, end: range.end + moved })
  }
  // The rows not drawn take the room they would: as measured when they were drawn, else estimated
  // (see chatHeights.ts). Worked out again as the rows drawn change, with those measured meanwhile.
  const tops = useMemo(() => heights.tops(blocks, blockKey), [heights, blocks, listWidth, column, range, endRows])
  // The rows drawn: those in view and a few on each side (see fitWindow).
  const start = range ? Math.min(range.start, Math.max(0, blocks.length - 1)) : Math.max(0, blocks.length - (endRows ?? endRowsFor(tops, window.innerHeight * 2)))
  const end = range ? Math.max(start, Math.min(range.end, blocks.length)) : blocks.length
  const onPage = start > 0 || end < blocks.length ? blocks.slice(start, end) : blocks
  const blockElement = (index: number) => listRef.current?.children[index + Number(beforeRef.current !== null)] as HTMLElement | undefined
  // The rows to draw for a row to be put at the top of the view, `inset` px into it.
  const windowAround = (index: number, inset = 0) => {
    const view = listRef.current?.clientHeight || window.innerHeight
    const last = Math.max(index, rowAtHeight(tops, tops[index]! + inset + view))
    return { start: Math.max(0, index - CHAT_OVERSCAN), end: Math.min(blocks.length, last + 1 + CHAT_OVERSCAN) }
  }
  const spaceAbove = tops[start]!
  const spaceBelow = tops[blocks.length]! - tops[end]!
  // The rows on the page, measured for when they leave it (the gap after each included), and the
  // list's width, should it have changed. Not while the chat is hidden, which lays nothing out.
  const measureRows = (el: HTMLElement) => {
    const width = el.clientWidth
    if (!width) return
    if (passes.current.count <= SETTLING_PASSES && heights.setWidth(width, columnLimit())) {
      setListWidth(widthStep(width))
      setColumn(columnLimit())
    }
    if (showEmpty) return
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      if (!row) break
      const next = row.nextElementSibling as HTMLElement | null
      heights.note(blockKey(onPage[i]!), next ? next.offsetTop - row.offsetTop : row.offsetHeight + (parseFloat(getComputedStyle(el).rowGap) || 0), blocks, start + i)
    }
  }
  /** The first and last rows in view, drawn or not: where the view is in the room of rows not drawn, by `tops`. */
  const rowsInView = (el: HTMLElement): { first: number; last: number } | null => {
    const firstRow = blockElement(0)
    const lastRow = blockElement(onPage.length - 1)
    if (!firstRow || !lastRow) return null
    const drawnTop = firstRow.offsetTop
    const drawnBottom = lastRow.offsetTop + lastRow.offsetHeight
    const rowAt = (y: number) => {
      if (y < drawnTop) return Math.min(start, rowAtHeight(tops, tops[start]! - (drawnTop - y)))
      if (y >= drawnBottom) return Math.max(end - 1, rowAtHeight(tops, tops[end]! + (y - drawnBottom)))
      // Among the rows drawn, the last to start at or above it.
      let lo = 0
      let hi = onPage.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (blockElement(mid)!.offsetTop <= y) lo = mid
        else hi = mid - 1
      }
      return start + lo
    }
    return { first: rowAt(el.scrollTop), last: rowAt(el.scrollTop + el.clientHeight - 1) }
  }
  /**
   * The rows drawn follow the view: those in it and CHAT_OVERSCAN more on each side. Moved once
   * fewer than CHAT_SLACK are left beyond it on a side, or twice as many as that are, not on every
   * scroll. While text in the list is selected, or the rows do not settle, rows are only added.
   */
  const fitWindow = (el: HTMLElement) => {
    // Hidden, nothing is in view: the rows drawn stay as they are until it is shown again.
    if (showEmpty || !el.clientHeight) return
    const view = rowsInView(el)
    if (!view) return
    const count = blocks.length
    const keep = selectedIn(el) || passes.current.count > SETTLING_PASSES
    let want = { start: Math.max(0, view.first - CHAT_OVERSCAN), end: Math.min(count, view.last + 1 + CHAT_OVERSCAN) }
    if (keep) want = { start: Math.min(want.start, start), end: Math.max(want.end, end) }
    if (range === null && stick.current) {
      // Following the end: the last rows, from a few above the view.
      const short = start > Math.max(0, view.first - CHAT_SLACK)
      const long = !keep && view.first - start > 2 * CHAT_OVERSCAN
      if ((short || long || endRows === null) && count - want.start !== endRows) redraw(() => setEndRows(count - want.start))
      return
    }
    const short = start > Math.max(0, view.first - CHAT_SLACK) || end < Math.min(count, view.last + 1 + CHAT_SLACK)
    const long = !keep && (view.first - start > 2 * CHAT_OVERSCAN || end - 1 - view.last > 2 * CHAT_OVERSCAN)
    if ((range === null || short || long) && (range?.start !== want.start || range.end !== want.end)) redraw(() => setRange(want))
  }

  // The parts of a long conversation not read take about the room they would, turn by turn (see
  // shared/chatOutline.ts): the scrollbar is the whole conversation's. Estimated for the list's width.
  const unread = useMemo(() => {
    if (!outline || !listWidth || !loaded) return null
    const tops = turnTops(outline, listWidth, column)
    const turns = outline.at.length
    // The turns before the items (the one they start in, too), and those from where they end.
    const first = before > 0 ? turnFrom(outline, before) : 0
    const last = after === null ? turns : turnFrom(outline, after)
    const above = tops[first]!
    const below = tops[turns]! - tops[last]!
    // A conversation too long to lay out whole: its parts not read take less room, alike.
    const scale = Math.min(1, UNREAD_MAX_PX / Math.max(1, above + below))
    return { tops, first, last, above: above * scale, below: below * scale, scale }
  }, [outline, listWidth, column, loaded, before, after])
  const unreadAbove = unread?.above ?? 0
  const unreadBelow = unread?.below ?? 0
  /**
   * Scrolled into a part not read (`y` px into the room it takes above the items, or below them):
   * the turn there is read (see readWanted), and the view is put where it was in it.
   */
  const goToUnread = (where: 'above' | 'below', y: number) => {
    if (!unread || !outline) return
    const { tops, first, last, scale } = unread
    const estimated = (where === 'above' ? 0 : tops[last]!) + y / scale
    const turn = Math.max(where === 'above' ? 0 : last, Math.min(where === 'above' ? first - 1 : outline.at.length - 1, turnAtHeight(tops, estimated)))
    const at = outline.at[turn]
    if (at === undefined) return
    stick.current = false
    setAtEnd(false)
    reading.current = []
    landing.current = { at, inset: Math.max(0, (estimated - tops[turn]!) * scale) }
    goingTimer.current ??= setTimeout(readWanted, UNREAD_WAIT_MS)
  }
  /** Reads the part the view is in now. One at a time: a read overtaken by the next is thrown away. */
  const readWanted = () => {
    goingTimer.current = null
    const want = landing.current
    if (!want) return
    const c = conversationFor(session)
    if (c.view.reading === 'part') {
      goingTimer.current = setTimeout(readWanted, UNREAD_WAIT_MS)
      return
    }
    void readPart(c, want.at)
    // Read meanwhile (what came after the items reached it): nothing to go to.
    if (c.partAt !== want.at) {
      landing.current = null
      closePeek()
    }
  }
  /** In a part not read, and none of what is read in view: that part is gone to (see goToUnread). */
  const inUnread = (el: HTMLElement): boolean => {
    if (unreadAbove > 0 && el.scrollTop + el.clientHeight < unreadAbove) {
      goToUnread('above', el.scrollTop)
      return true
    }
    const belowStart = el.scrollHeight - unreadBelow
    if (unreadBelow > 0 && el.scrollTop > belowStart) {
      goToUnread('below', el.scrollTop - belowStart)
      return true
    }
    return false
  }
  const landedBlock = (key: string) => blocks.findIndex((b) => blockKey(b) === key || (b.kind === 'turn-steps' && b.blocks.some((x) => blockKey(x) === key)))
  // The part not read that `y` is in, in a list `height` tall, and how far into it; null when read.
  const unreadAt = (y: number, height: number): { where: 'above' | 'below'; into: number } | null => {
    if (unreadAbove > 0 && y < unreadAbove) return { where: 'above', into: y }
    const belowStart = height - unreadBelow
    return unreadBelow > 0 && y > belowStart ? { where: 'below', into: y - belowStart } : null
  }
  // Before the other layout effects, which ask for another drawing through `redraw` (or `measureRows`).
  // What they ask for is drawn before any microtask runs, so one tells the next change from this one.
  useLayoutEffect(() => {
    const p = passes.current
    if (p.count === 0) {
      queueMicrotask(() => {
        p.count = 0
        p.last = []
      })
    }
    p.count++
    if (p.count <= SETTLING_PASSES - 6) return
    const el = listRef.current
    if (p.last.length < 8) p.last.push(`${start}-${end}/${el?.clientWidth ?? 0}/${Math.round(el?.scrollTop ?? 0)}`)
    if (p.count === SETTLING_PASSES + 1) {
      logPageProblem(`A chat's rows did not settle: ${blocks.length} rows, ${held.current ? 'scrollbar held' : stick.current ? 'at the end' : 'reading above'}, view ${el?.clientHeight ?? 0} of ${el?.scrollHeight ?? 0}; drawn ${p.last.join(' ')}`)
    }
  })
  /** From a layout effect: asks for another drawing, unless this change had too many already. */
  const redraw = (change: () => void) => {
    if (passes.current.count < MOST_PASSES) change()
  }
  // Gone to a part (see goToUnread): the view where it was scrolled to in it, once the turn is drawn.
  useLayoutEffect(() => {
    const want = landing.current
    const el = listRef.current
    if (!want || !el || !loaded || held.current) return
    if (landed?.at !== want.at) {
      // Another part came that has the place wanted: nothing more is read for it, so the rows where
      // the view is are drawn (the scrollbar let go while that part was on its way).
      if (want.at >= props.conversation.before && (props.conversation.after === null || want.at < props.conversation.after) && !unreadAt(el.scrollTop, el.scrollHeight)) {
        landing.current = null
        readAtScroll(el)
      } else if (!goingTimer.current && readingFile !== 'part') landing.current = null // It could not be read.
      return
    }
    const index = landed.key ? landedBlock(landed.key) : -1
    if (index < 0) {
      landing.current = null
      return
    }
    if (index < start || index >= end) {
      redraw(() => setRange(windowAround(index, want.inset)))
      return
    }
    const block = blockElement(index - start)
    if (!block) return
    landing.current = null
    el.scrollTop = block.offsetTop + Math.min(want.inset, Math.max(0, block.offsetHeight - 1))
    lastTop.current = el.scrollTop
    rememberView(noteReading(el))
    fitWindow(el)
  }, [landed, blocks, start, end, loaded, letGoes, readingFile])
  // The list is where the thumb was let go: it is seen again.
  useLayoutEffect(() => {
    if (peeked.current && loaded && !held.current && !landing.current && !jump.current) closePeek()
  })

  /** The rooms as tall as they are drawn again, not as they were made while the scrollbar was held. */
  const roomsAsDrawn = () => {
    for (const room of [beforeRef.current, afterRef.current]) if (room) room.style.flexBasis = ''
    listRef.current?.style.removeProperty('--held-height')
  }
  // The list changes while the scrollbar is held too (a reply comes in, a part is read): the room
  // below the rows, then above, gives or takes the difference. Their flex basis, which stands in
  // for the height set as they are drawn until it is cleared. (A negative margin would not do: the
  // list goes no shorter than where its last box ends.) Nor is it shorter for a moment, before this
  // is heard of: the browser would move a view at its end up right then, and the end would not be
  // followed. --held-height keeps it (see styles.css); what it holds is kept a pixel shorter, as
  // heights are told in whole pixels.
  const keepHeight = (el: HTMLElement) => {
    const last = el.lastElementChild as HTMLElement | null
    if (!last) return
    let off = heldHeight.current - 1 - (last.offsetTop + last.offsetHeight + heldPadding.current)
    for (const room of [afterRef.current, beforeRef.current]) {
      if (!room || !off) continue
      const was = room.offsetHeight
      const next = Math.max(0, was + off)
      room.style.flexBasis = `${next}px`
      off -= next - was
    }
  }
  // The conversation as it is now, in pieces, as the thumb is taken hold of.
  const takePlaces = (el: HTMLElement): HeldView => {
    measureRows(el)
    const rowTops = heights.tops(blocks, blockKey)
    const turns = unread?.first ?? 0
    const later = unread?.last ?? 0
    const more = unread ? unread.tops.length - 1 - later : 0
    const count = turns + blocks.length + more + 1
    const pieces = new Float64Array(count + 1)
    const start0 = parseFloat(getComputedStyle(el).paddingTop) || 0
    for (let i = 0; i < turns; i++) pieces[i] = start0 + unread!.tops[i]! * unread!.scale
    const rowsStart = start0 + unreadAbove
    for (let i = 0; i < blocks.length; i++) pieces[turns + i] = rowsStart + rowTops[i]!
    const rowsEnd = rowsStart + rowTops[blocks.length]!
    for (let i = 0; i < more; i++) pieces[turns + blocks.length + i] = rowsEnd + (unread!.tops[later + i]! - unread!.tops[later]!) * unread!.scale
    // What is below them all: the working row, a reply coming in.
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0
    const last = afterRef.current ?? blockElement(onPage.length - 1)
    const belowTop = last ? last.offsetTop + last.offsetHeight + gap : rowsEnd + unreadBelow
    pieces[count - 1] = rowsEnd + unreadBelow
    pieces[count] = pieces[count - 1]! + Math.max(0, el.scrollHeight - belowTop)
    // What is at the thumb's line, so that the same is drawn there.
    const y = el.scrollTop + lineAt(el.scrollTop, el.scrollHeight - el.clientHeight, el.clientHeight)
    const first = blockElement(0)
    let shown = y
    if (y >= belowTop) shown = pieces[count - 1]! + (y - belowTop)
    else if (afterRef.current && y >= afterRef.current.offsetTop) shown = Math.min(pieces[count - 1]!, pieces[turns + end]! + (y - afterRef.current.offsetTop))
    else if (first && y < first.offsetTop) shown = Math.min(pieces[turns + start]!, y)
    else if (first) {
      let i = 0
      while (i + 1 < onPage.length && blockElement(i + 1)!.offsetTop <= y) i++
      shown = pieces[turns + start + i]! + (y - blockElement(i)!.offsetTop)
    }
    return { places: new HeldPlaces(pieces, el.scrollTop, shown), outline: unread ? outline : undefined, turns, later, blocks, before }
  }
  /** The turn a piece of the held view is, when it is one not read. */
  const turnOf = (h: HeldView, piece: number): number | null => {
    if (piece < h.turns) return piece
    const turn = h.later + piece - h.turns - h.blocks.length
    return h.outline && piece >= h.turns + h.blocks.length && turn < h.outline.at.length ? turn : null
  }
  const rowsOfPiece = (h: HeldView, piece: number): readonly ChatShown[] | undefined => {
    const turn = turnOf(h, piece)
    if (turn === null) return h.blocks.slice(piece - h.turns, piece - h.turns + 1)
    const shown = conversationFor(session).glimpses.of(h.outline!, turn)
    // The turn the rows start in: what they have of it is theirs.
    return shown && piece === h.turns - 1 && h.outline!.replyAt[turn]! >= h.before ? shown.filter((b) => b.kind === 'user') : shown
  }
  // The thumb held, and the list scrolled by it: the conversation there, drawn over the list in the same frame.
  const showPlace = (el: HTMLElement) => {
    const h = heldView.current
    const peek = peekRef.current
    if (!h || !peek || !el.clientHeight) return
    const view = { width: el.clientWidth, height: el.clientHeight }
    const most = el.scrollHeight - el.clientHeight
    const draw = (top: number) => drawPlace(peek, h.places, h.places.at(top, most), lineAt(top, most, view.height), view, (piece) => rowsOfPiece(h, piece), blockKey)
    const drawn = draw(el.scrollTop)
    missed.current = !drawn
    // Not here yet: what is on screen stays, from the start (the list scrolls away under it).
    if (drawn) peeked.current = drawn
    else peeked.current ??= draw(h.places.takenAt)
    readGlimpses(h, h.places.at(el.scrollTop, most).piece)
  }
  // The turns not read around a piece, then the others: for the thumb to find them here.
  const readGlimpses = (h: HeldView, piece: number) => {
    if (!h.outline || !held.current) return
    const turn = turnOf(h, piece) ?? (piece < h.turns + h.blocks.length ? h.turns - 1 : h.outline.at.length - 1)
    conversationFor(session).glimpses.read(h.outline, turn, () => {
      if (held.current && missed.current) showPlaceNow.current()
    })
  }
  const showPlaceNow = useRef(() => {})
  showPlaceNow.current = () => {
    if (listRef.current) showPlace(listRef.current)
  }
  // When the conversation changes: the newest in view while following the end; else the block
  // being read where it was.
  const keepView = () => {
    const el = listRef.current
    if (!el) return
    measureRows(el)
    if (held.current) {
      // Hidden meanwhile: nothing is laid out to go by.
      if (!el.clientHeight) return
      keepHeight(el)
      // Drawn again for what changed (the view's size, a reply coming in), once this is.
      if (peeked.current) queueMicrotask(() => { if (held.current) showPlaceNow.current() })
      return
    }
    if (stick.current) {
      const top = el.scrollTop
      const bottom = Math.max(0, el.scrollHeight - el.clientHeight)
      if (Math.abs(bottom - top) >= 1) endGlide.toEnd(el, session.id, bottom - top, glides())
      else {
        lastTop.current = top
        endGlide.at(el, session.id)
      }
      fitWindow(el)
      return
    }
    // A scrollbar drag can land in empty space. Once that part is drawn, put its estimated
    // first visible block in view using its actual position.
    const target = jump.current
    if (target && target.index >= start && target.index < end) {
      const block = blockElement(target.index - start)
      if (block) {
        jump.current = null
        el.scrollTop = target.inset === null ? 0 : block.offsetTop + Math.min(target.inset, Math.max(0, block.offsetHeight - 1))
        lastTop.current = el.scrollTop
        rememberView(noteReading(el))
        fitWindow(el)
        return
      }
    }
    // The first block read that is still on the page: one folded away gives way to the next.
    const at = reading.current.find((r) => r.el.isConnected)
    if (at) {
      // Scrolled, and not heard of yet (the event comes with the next frame): by that much the view
      // is on from what was being read. Not a view the browser brought up as the list got shorter,
      // nor one it put back at the top.
      const moved = el.scrollTop > 0 && lastTop.current <= el.scrollHeight - el.clientHeight + 1
      const unheard = moved ? el.scrollTop - lastTop.current : 0
      const want = at.el.offsetTop - at.top + unheard
      if (Math.abs(el.scrollTop - want) > 1) {
        el.scrollTop = want
        // Still a scroll to be heard of, unless the top of the list was reached.
        lastTop.current = want < 0 ? el.scrollTop : el.scrollTop - unheard
        // The top of the list reached first (the rows above were estimated taller): they stay where
        // they are now, not where they were, as what came before is added above.
        if (want < 0) rememberView(noteReading(el))
      }
      // The rows drawn there were estimated: those still to draw around the view.
      fitWindow(el)
    }
  }
  useLayoutEffect(keepView, [session.id, blocks, start, end, spaceAbove, spaceBelow, showEmpty, ...props.below, unreadAbove, unreadBelow])
  // What is read of a long conversation does not fill the view: what came before is read too (and
  // what comes after, in a part away from its end).
  useEffect(() => {
    const el = listRef.current
    // Going to a part not read (see goToUnread): not what is next to the items.
    // Held, the list stays as it is.
    if (!el || !loaded || readingFile || landing.current || held.current) return
    const unfilled = el.scrollHeight - unreadAbove - unreadBelow <= el.clientHeight + EARLIER_AT_PX
    // By where the view is, not by which rows are drawn: only those near it are (see fitWindow).
    if (earlier && (el.scrollTop < unreadAbove + EARLIER_AT_PX || unfilled)) void readEarlier(conversationFor(session))
    else if (later && (el.scrollHeight - unreadBelow - el.scrollTop - el.clientHeight < EARLIER_AT_PX || unfilled)) void readLater(conversationFor(session))
  }, [session, loaded, earlier, later, readingFile, start, end, blocks, unreadAbove, unreadBelow, letGoes])
  // Shown again: back where it was read, when it was not following the end. Once the whole
  // conversation is in (a long one comes oldest first): looked for in part of it, the block read
  // was not there, and the view stayed days back.
  const restoredFor = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (restoredFor.current === session.id || !loaded || !blocks.length) return
    const el = listRef.current
    const was = chatViews.get(session.id)
    if (!el) return
    if (!was || was.atEnd) {
      restoredFor.current = session.id
      return
    }
    // The block itself (the blocks before it may have changed: a page loaded anew shows the rows
    // of its turns as they were folded then); by its place only for a view kept without one.
    const at = was.key ? blocks.findIndex((b) => blockKey(b) === was.key) : was.index >= 0 ? (was.from ?? start) + was.index : -1
    if (at >= 0 && at < blocks.length && (at < start || at >= end)) {
      redraw(() => setRange(windowAround(at, Math.max(0, -was.top))))
      return
    }
    const block = at >= start && at < end ? blockElement(at - start) : undefined
    restoredFor.current = session.id
    // Gone (or never found): the latest, not some other place far back.
    if (!block) return followLatest()
    el.scrollTop = block.offsetTop - was.top
    lastTop.current = el.scrollTop
    rememberView(noteReading(el))
    fitWindow(el)
  }, [session.id, loaded, blocks.length > 0, start, end])
  // A block that grows after it is drawn (a picture, a diagram, a row opened) keeps the view
  // where it was: at the end, or on the block being read. One watcher for the list, following its
  // blocks as they come and go: made anew on every render (each piece of a streamed reply), it
  // measured every block again each time, and the view was laid out once more for it.
  const keepViewNow = useRef(keepView)
  keepViewNow.current = keepView
  const watched = useRef<{ list: HTMLElement; stop: () => void } | null>(null)
  useEffect(() => {
    const el = listRef.current
    if (watched.current?.list === el) return
    watched.current?.stop()
    watched.current = null
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => keepViewNow.current())
    const blockOf = (node: Node): node is Element => node instanceof Element && node !== beforeRef.current && node !== afterRef.current
    watch.observe(el, { box: 'border-box' })
    for (const child of el.children) if (blockOf(child)) watch.observe(child, { box: 'border-box' })
    const changes = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.removedNodes) if (node instanceof Element) watch.unobserve(node)
        for (const node of r.addedNodes) if (blockOf(node)) watch.observe(node, { box: 'border-box' })
      }
    })
    changes.observe(el, { childList: true })
    watched.current = {
      list: el,
      stop: () => {
        changes.disconnect()
        watch.disconnect()
      },
    }
  })
  // Let go of when taken off the page; put on it again (as React's strict mode does in development),
  // the effect above makes a new one.
  useEffect(
    () => () => {
      watched.current?.stop()
      watched.current = null
    },
    [],
  )
  // Where it was, for the next time it is shown.
  const rememberView = (index: number) => {
    const key = index >= 0 && onPage[index] ? blockKey(onPage[index]) : undefined
    chatViews.set(session.id, { atEnd: stick.current, from: start, index, top: reading.current[0]?.top ?? 0, ...(key ? { key } : {}) })
  }
  const noteReading = (el: HTMLElement) => {
    const seen: { el: HTMLElement; top: number }[] = []
    const above: { el: HTMLElement; top: number }[] = []
    const top = el.scrollTop
    const height = el.clientHeight
    const beforeCount = beforeRef.current ? 1 : 0
    for (let index = beforeCount; index < beforeCount + onPage.length; index++) {
      const c = el.children[index] as HTMLElement | undefined
      if (!c) break
      const at = { el: c, top: c.offsetTop - top }
      if (at.top + c.offsetHeight <= 0) {
        above.push(at)
        continue
      }
      seen.push(at)
      // Those in view, and a few below them.
      if (at.top > height && seen.length >= 10) break
    }
    // Then those above, nearest first: when all in view fold up into one row (the turn's
    // steps), its question above keeps the view where it was.
    reading.current = [...seen, ...above.slice(-40).reverse()]
    return seen.length ? above.length : above.length - 1
  }

  /**
   * Stays where it is while what is on the screen changes height, instead of following the end; where
   * nothing came of it below the view, the end is followed again.
   */
  const stayHere = (el: HTMLElement) => {
    endGlide.stop()
    stick.current = false
    noteReading(el)
    // Once it has opened and been laid out.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) {
        stick.current = true
        reading.current = []
      } else {
        setAtEnd(false)
        rememberView(noteReading(el))
      }
    }))
  }

  /**
   * A row about to be opened by this click, while following the end of a conversation at rest: the
   * end is left, so that the row stays where it was pressed and what it opens to reads on below it.
   */
  const onOpenRow = (e: MouseEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (replying || !stick.current || !(e.target instanceof Element)) return
    const opens = e.target.closest('summary, .chat-plan-more')
    // A button or link on the row does its own thing and leaves the row as it is.
    const control = e.target.closest('a, button')
    if (!opens || (control && control !== opens) || (opens.parentElement instanceof HTMLDetailsElement && opens.parentElement.open)) return
    stayHere(el)
  }

  const readAtScroll = (el: HTMLElement) => {
    const first = blockElement(0)
    const last = blockElement(onPage.length - 1)
    if (!first || !last) return
    const top = el.scrollTop
    const bottom = afterRef.current?.offsetTop ?? last.offsetTop + last.offsetHeight
    // None of the rows drawn in view (the scrollbar dragged, a long fling): the row there is gone to.
    // With some in view, they keep where they are as the rows around them are drawn (see fitWindow).
    const inBefore = start > 0 && top + el.clientHeight <= first.offsetTop
    if (inBefore || (end < blocks.length && top >= bottom)) {
      // Where the view's top is among the rows, by their heights (`tops` counts from the first row).
      const y = inBefore ? tops[start]! - (first.offsetTop - top) : tops[end]! + (top - bottom)
      const index = top === 0 ? 0 : Math.max(0, Math.min(blocks.length - 1, rowAtHeight(tops, y)))
      const inset = top === 0 ? null : Math.max(0, y - tops[index]!)
      reading.current = []
      jump.current = { index, inset }
      redraw(() => setRange(windowAround(index, inset ?? 0)))
      return
    }
    rememberView(noteReading(el))
    fitWindow(el)
  }

  /**
   * The match find starts at: the first on the screen, else the first below it, else the last (the
   * nearest above).
   */
  const findStart = (matches: readonly ChatFindMatch[]): number => {
    const list = listRef.current
    if (!list) return matches.length - 1
    const view = list.getBoundingClientRect()
    let lastInView = -1
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      const box = row?.getBoundingClientRect()
      if (!row || !box || box.bottom <= view.top || box.top >= view.bottom) continue
      lastInView = start + i
      const first = matches.findIndex((m) => m.blockIndex === start + i)
      if (first < 0) continue
      const ranges = rangesOfQuery(row, matches[first]!.query)
      for (let k = 0; k < ranges.length; k++) {
        const at = ranges[k]!.getBoundingClientRect()
        // One in a closed row takes no room.
        if (at.height && at.top >= view.top + underFindBar(list)) return matches[first + k]?.blockIndex === start + i ? first + k : first
      }
    }
    const below = lastInView < 0 ? -1 : matches.findIndex((m) => m.blockIndex > lastInView || (m.at !== undefined && after !== null && m.at >= after))
    return below >= 0 ? below : matches.length - 1
  }

  // Every other match on the page is marked faintly, as long as find is open: drawn anew as rows
  // come, open or are written in, a few times a second at most.
  const findQuery = searchMatch?.query
  useEffect(() => {
    const list = listRef.current
    if (!findQuery || !list || !globalThis.CSS?.highlights) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const mark = () => {
      timer = null
      const all = new Highlight()
      for (const row of list.children) {
        if (row !== beforeRef.current && row !== afterRef.current) for (const range of rangesOfQuery(row as HTMLElement, findQuery)) all.add(range)
      }
      CSS.highlights.set('chat-find-all', all)
    }
    mark()
    const changes = new MutationObserver(() => {
      timer ??= setTimeout(mark, 200)
    })
    changes.observe(list, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open'] })
    return () => {
      changes.disconnect()
      if (timer) clearTimeout(timer)
      CSS.highlights.delete('chat-find-all')
    }
  }, [findQuery])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!searchMatch || !list) return
    const { blockIndex } = searchMatch
    // The chat is taken to a match once for each asking. Drawn again after that (other rows, as the
    // person scrolls), it only marks the words.
    const ask = String(searchMatch.ask)
    const gone = matchShown.current === ask
    // In a part of a long conversation not read: that part is read, and the match is then here.
    // Not one gone to already, and left there as the chat went back to the end.
    if (blockIndex < 0) {
      const reading = `reading ${ask}`
      if (gone || matchShown.current === reading || searchMatch.at === undefined) return
      matchShown.current = reading
      stick.current = false
      setAtEnd(false)
      void readPart(conversationFor(session), searchMatch.at)
      return
    }
    if (!gone) {
      // The scrollbar held meanwhile: the match is what to show, not the thumb's place.
      if (held.current || peeked.current) {
        held.current?.()
        roomsAsDrawn()
        closePeek()
      }
    }
    // One already read: a part on its way for a match stepped past is not gone to.
    if (!gone) {
      landing.current = null
      const conversation = conversationFor(session)
      if (conversation.partAt !== null) dropPart(conversation, conversation.partAt)
    }
    if (blockIndex < start || blockIndex >= end) {
      if (!gone) {
        stick.current = false
        setAtEnd(false)
        redraw(() => setRange(windowAround(blockIndex)))
      }
      return
    }
    const block = blockElement(blockIndex - start)
    const message = block?.matches('[data-chat-find-current]') ? block : block?.querySelector<HTMLElement>('[data-chat-find-current]')
    if (!message) return
    const range = rangeOfChatMatch(message, searchMatch)
    // A match in a folded section opens it.
    for (let fold = range?.startContainer.parentElement?.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true
    if (range && globalThis.CSS?.highlights) {
      const current = new Highlight(range)
      current.priority = 1
      CSS.highlights.set('chat-find', current)
    }
    if (!gone) {
      matchShown.current = ask
      const target = range?.getBoundingClientRect() ?? message.getBoundingClientRect()
      const view = list.getBoundingClientRect()
      // One already on the screen, clear of the find bar, is marked where it is.
      const bar = underFindBar(list)
      if (target.top < view.top + bar || target.bottom > view.bottom) {
        stick.current = false
        setAtEnd(false)
        list.scrollTop += target.top - view.top - bar
        lastTop.current = list.scrollTop
        rememberView(noteReading(list))
        fitWindow(list)
      } else if (stick.current && !replying && target.top - (list.scrollHeight - list.scrollTop - list.clientHeight) < view.top + bar) {
        // Finding it may have opened its row: going on to the end would carry it off the screen.
        stayHere(list)
      }
    }
    return () => { globalThis.CSS?.highlights?.delete('chat-find') }
  }, [searchMatch, start, end])

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (!loaded || el.scrollTop === lastTop.current) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    // Held: the thumb's place is shown over the list, which goes there once it is let go (see letGo).
    if (held.current) {
      heldTo(el)
      return
    }
    // Scrolled on before the place the thumb was let go at was read: it is not gone to.
    if (peeked.current) closePeek()
    // Up during a glide to the end, however little: the person's, as the glide only goes down. It
    // stops the glide before anything below takes the view back to the end.
    const movedUp = endGlide.heardUp(el.scrollTop, lastTop.current, el.scrollHeight - el.clientHeight) || el.scrollTop < lastTop.current - 1
    lastTop.current = el.scrollTop
    // Far into a part not read (the scrollbar dragged there): that part, not the one next to what is read.
    if (inUnread(el)) return
    // Back to what is read before the part scrolled to came: it is not gone to.
    if (landing.current) {
      dropPart(conversationFor(session), landing.current.at)
      landing.current = null
    }
    if (earlier && el.scrollTop < unreadAbove + EARLIER_AT_PX) void readEarlier(conversationFor(session))
    if (later && el.scrollHeight - unreadBelow - el.scrollTop - el.clientHeight < EARLIER_AT_PX) void readLater(conversationFor(session))
    // Following the end and not moved up, yet not at it: what is there grew before this
    // scroll was heard of (a long conversation arriving, a picture laid out). On to the end.
    if (stick.current && !near && !movedUp) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
      return
    }
    // The end of a part away from the conversation's end is not its end: the view stays where
    // it is as what comes after is read below it.
    stick.current = near && !later
    setAtEnd(stick.current)
    if (stick.current) {
      // Back at the end: the older blocks leave the page again.
      reading.current = []
      chatViews.set(session.id, { atEnd: true, from: null, index: -1, top: 0 })
      // The rows drawn stay as they are, now counted from the end.
      if (range !== null) {
        setRange(null)
        setEndRows(blocks.length - start)
      }
      return
    }
    // Drawn in this frame: a frame later, a view dragged past the rows drawn is painted without them.
    flushSync(() => readAtScroll(el))
  }
  // The thumb held, and the list scrolled by it. At the end of the track is the end of the whole
  // conversation, whichever part of it is read: let go there, it is followed (see letGo).
  const heldTo = (el: HTMLElement) => {
    lastTop.current = el.scrollTop
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    setAtEnd(stick.current)
    showPlace(el)
  }
  // Let go of the scrollbar: the list is taken to what was drawn over it, and kept in place again.
  const letGo = useRef(() => {})
  letGo.current = () => {
    const el = listRef.current
    const h = heldView.current
    // Scrolled since the last it was heard of: where the thumb was let go is what counts.
    if (el && h && el.clientHeight && el.scrollTop !== lastTop.current) heldTo(el)
    const rows = peeked.current
    roomsAsDrawn()
    setLetGoes((n) => n + 1)
    if (!el || !h || !rows) {
      keepViewNow.current()
      return
    }
    // Where the list is as it is drawn again: not scrolled by the person from here.
    lastTop.current = el.scrollTop
    if (stick.current) {
      followLatest()
      return
    }
    reading.current = []
    const row = missed.current ? undefined : rows[0]
    const index = row ? landedBlock(row.key) : -1
    if (row && index >= 0) {
      jump.current = { index, inset: -row.top }
      flushSync(() => setRange(windowAround(index, Math.max(0, -row.top))))
      keepViewNow.current()
      closePeek()
      return
    }
    const turn = row ? turnOf(h, row.piece) : null
    if (row && turn !== null) {
      // In a part not read: it is read around that row's line, and what is drawn stays until it is here.
      const asked = row.key.startsWith('user:')
      landing.current = { at: (asked ? h.outline!.at : h.outline!.replyAt)[turn]!, inset: -row.top }
      readWanted()
      return
    }
    // Let go before what its place shows came: the list goes there as it does when scrolled there.
    const unreadThere = unreadAt(el.scrollTop, el.scrollHeight)
    if (unreadThere) goToUnread(unreadThere.where, unreadThere.into)
    else {
      closePeek()
      if (loaded) readAtScroll(el)
    }
  }
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    // On its scrollbar: the list itself, right of what it shows.
    if (e.button !== 0 || e.target !== el || e.nativeEvent.offsetX < el.clientWidth) return
    held.current?.()
    endGlide.stop()
    // Taken again before the place it was let go at was read: on from there, which is still shown.
    if (landing.current) {
      dropPart(conversationFor(session), landing.current.at)
      landing.current = null
    }
    if (!peeked.current || !heldView.current) heldView.current = takePlaces(el)
    heldHeight.current = el.scrollHeight
    heldPadding.current = parseFloat(getComputedStyle(el).paddingBottom) || 0
    el.style.setProperty('--held-height', `${heldHeight.current}px`)
    const { glimpses } = conversationFor(session)
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = () => {
      held.current?.()
      letGo.current()
    }
    // The browser scrolls the list apart from the page, which is told at its next frame: the last
    // of the drag is there by then. (A window not seen draws no frames.)
    const up = () => {
      if (timer) return
      frame = requestAnimationFrame(done)
      timer = setTimeout(done, LET_GO_WAIT_MS)
    }
    // The button let go outside the window may not be heard of: seen at the next move without it.
    const move = (m: globalThis.MouseEvent) => {
      if (!(m.buttons & 1)) up()
    }
    for (const what of LET_GO_BY) window.addEventListener(what, up, true)
    window.addEventListener('mousemove', move, true)
    held.current = () => {
      held.current = null
      glimpses.stop()
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      for (const what of LET_GO_BY) window.removeEventListener(what, up, true)
      window.removeEventListener('mousemove', move, true)
    }
    readGlimpses(heldView.current, heldView.current.turns)
  }
  /** The row at the top of the view, -1 while none is drawn there. */
  const topRow = () => {
    const el = listRef.current
    if (!el) return -1
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      if (row && row.offsetTop + row.offsetHeight > el.scrollTop + 24) return start + i
    }
    return -1
  }
  // Taken to a message the person picked (see messageRail.tsx): its row at the top, or, in a part not
  // read, that part read and gone to. The view no longer follows the end, a reply coming in or not.
  // The last pick is gone to: a part asked for by an earlier one, still being read, is let go.
  const goToMessage = (to: { index: number; at?: number }) => {
    const el = listRef.current
    if (!el) return
    held.current?.()
    endGlide.stop()
    closePeek()
    stick.current = false
    setAtEnd(false)
    reading.current = []
    jump.current = null
    if (goingTimer.current) {
      clearTimeout(goingTimer.current)
      goingTimer.current = null
    }
    if (landing.current) {
      dropPart(conversationFor(session), landing.current.at)
      landing.current = null
    }
    if (to.index < 0) {
      if (to.at === undefined) return
      landing.current = { at: to.at, inset: -8 }
      readWanted()
      return
    }
    jump.current = { index: to.index, inset: -8 }
    flushSync(() => setRange(windowAround(to.index)))
    keepViewNow.current()
  }
  return { findStart, onOpenRow, topRow, goToMessage, listRef, beforeRef, afterRef, peekRef, atEnd, followLatest, onScroll, onMouseDown, start, end, onPage, spaceAbove, spaceBelow, unreadAbove, unreadBelow }
}
