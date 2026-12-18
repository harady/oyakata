// Which rows of a chat's conversation are drawn, and where its view is kept as the conversation
// changes; reading more of a long conversation as the view nears what is not read yet.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject, type UIEvent } from 'react'
import { flushSync } from 'react-dom'
import type { ChatShown, Session } from '@oyakata/core'
import { turnAtHeight, turnFrom, turnTops } from '../../shared/chatOutline'
import { rangeOfChatMatch, type ChatFindMatch } from './chatFind'
import { RowHeights, rowAtHeight, widthStep } from './chatHeights'
import { conversationFor, dropPart, readEarlier, readLater, readLatest, readPart, type useConversation } from './chatConversation'
import { chatViews } from './chatViewState'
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
/**
 * Scrolled into a part of a long conversation not read, the part under the view is read this long
 * after, and again as the view goes on: waiting for the scrolling to rest left it blank for as
 * long as the scrollbar was dragged.
 */
const UNREAD_WAIT_MS = 50
/** The most room the parts not read take: a browser lays out no taller page than about 16 million pixels. */
const UNREAD_MAX_PX = 8_000_000
/**
 * Following the end as a reply comes in, the view glides the few lines it grew by instead of
 * jumping them: jumped, the reply moved a line at a time with stops in between, and several lines
 * in one frame as short lines came together. Each frame it goes the share of the way left that
 * this time constant gives (nine tenths in about 100 ms). Growth beyond GLIDE_MOST_PX (a long
 * message laid out at once) is jumped to, as is any while the list changes size.
 */
const GLIDE_MS = 45
const GLIDE_MOST_PX = 400
/** Glides are left out where the person asks for less motion, and in a window not drawn. */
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
}) {
  const { session, blocks, showEmpty, searchMatch, matchShown } = props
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
  // The scrollbar held with the mouse (see onMouseDown): the view is the pointer's then. The app
  // puts it nowhere, and keeps the list as tall as it was (see keepHeight): the thumb would leave
  // the pointer behind, put elsewhere, or as the browser drops a move after each change of height.
  const heldHeight = useRef(0)
  const heldPadding = useRef(0)
  const heldPaddingTop = useRef(0)
  const held = useRef<(() => void) | null>(null)
  // Held, in a long conversation read in part: the row kept on the screen, and how far down
  // the view it starts (see pin). Without it, only empty room shows until the button is let go: the
  // thumb moves on before a part asked for comes.
  const pinned = useRef<{ key: string; offset: number } | null>(null)
  const [letGoes, setLetGoes] = useState(0)
  useEffect(() => () => held.current?.(), [])
  // A glide to the end under way (see GLIDE_MS), and the list it was for: its session and height.
  const glide = useRef(0)
  const followed = useRef<{ session: string; height: number } | null>(null)
  useEffect(() => () => cancelAnimationFrame(glide.current), [])
  /** Following the end, which grew by `gap` pixels: glided to when a few lines, else jumped to. */
  const toEnd = (el: HTMLElement, gap: number) => {
    const was = followed.current
    followed.current = { session: session.id, height: el.clientHeight }
    if (gap > 0 && gap <= GLIDE_MOST_PX && was?.session === session.id && was.height === el.clientHeight && glides()) {
      if (glide.current) return
      let last = performance.now()
      const step = (now: number) => {
        glide.current = 0
        const list = listRef.current
        if (!list || !stick.current || held.current) return
        const bottom = Math.max(0, list.scrollHeight - list.clientHeight)
        const left = bottom - list.scrollTop
        if (left < 0.5) return
        const ms = Math.min(50, Math.max(0, now - last))
        last = now
        list.scrollTop = left > GLIDE_MOST_PX ? bottom : list.scrollTop + Math.max(1, left * (1 - Math.exp(-ms / GLIDE_MS)))
        lastTop.current = list.scrollTop
        glide.current = requestAnimationFrame(step)
      }
      glide.current = requestAnimationFrame(step)
      return
    }
    cancelAnimationFrame(glide.current)
    glide.current = 0
    el.scrollTop = el.scrollHeight
    lastTop.current = el.scrollTop
  }
  const followLatest = () => {
    // From a part away from the end (see readPart): the end is read again.
    readLatest(conversationFor(session))
    stick.current = true
    reading.current = []
    jump.current = null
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
  const tops = useMemo(() => heights.tops(blocks, blockKey), [heights, blocks, listWidth, range, endRows])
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
    if (passes.current.count <= SETTLING_PASSES && heights.setWidth(width)) setListWidth(widthStep(width))
    if (showEmpty) return
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      if (!row) break
      const next = row.nextElementSibling as HTMLElement | null
      heights.note(blockKey(onPage[i]!), next ? next.offsetTop - row.offsetTop : row.offsetHeight + (parseFloat(getComputedStyle(el).rowGap) || 0))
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
    // The row kept in place while the scrollbar is held stays drawn: with no room to move it by, the
    // view is not on it, and the rows there and those around it would take turns without end.
    const kept = held.current && pinned.current ? blocks.findIndex((b) => blockKey(b) === pinned.current!.key) : -1
    if (kept >= 0 && (kept < want.start || kept >= want.end)) return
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
    const tops = turnTops(outline, listWidth)
    const turns = outline.at.length
    // The turns before the items (the one they start in, too), and those from where they end.
    const first = before > 0 ? turnFrom(outline, before) : 0
    const last = after === null ? turns : turnFrom(outline, after)
    const above = tops[first]!
    const below = tops[turns]! - tops[last]!
    // A conversation too long to lay out whole: its parts not read take less room, alike.
    const scale = Math.min(1, UNREAD_MAX_PX / Math.max(1, above + below))
    return { tops, first, last, above: above * scale, below: below * scale, scale }
  }, [outline, listWidth, loaded, before, after])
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
    if (c.partAt !== want.at) landing.current = null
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
  // A part read while the scrollbar is held: its rows are shown in the view. It may come after the
  // thumb has moved on: where the thumb is now is shown if that is read by then, else asked for.
  useLayoutEffect(() => {
    if (!held.current || !landed) return
    roomsAsDrawn()
    if (landing.current?.at === landed.at) landing.current = null
    const y = lastTop.current
    const unreadThere = unreadAt(y, heldHeight.current)
    let index: number
    if (unreadThere) {
      goToUnread(unreadThere.where, unreadThere.into)
      // Until it comes, this part's rows. A line that shows nothing of its own names no row: the
      // part is read around it, so its middle.
      const found = landed.key ? landedBlock(landed.key) : -1
      index = found < 0 ? Math.floor(blocks.length / 2) : found
    } else {
      if (landing.current) {
        dropPart(conversationFor(session), landing.current.at)
        landing.current = null
      }
      index = Math.min(blocks.length - 1, rowAtHeight(tops, y - unreadAbove))
    }
    if (!blocks[index]) return
    pinned.current = { key: blockKey(blocks[index]!), offset: 0 }
    if (index < start || index >= end) redraw(() => setRange(windowAround(index)))
  }, [landed])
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
      }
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
  }, [landed, blocks, start, end, loaded, letGoes])

  /** The rooms as tall as they are drawn again, not as they were made while the scrollbar was held. */
  const roomsAsDrawn = () => {
    for (const room of [beforeRef.current, afterRef.current]) if (room) room.style.flexBasis = ''
    if (listRef.current) {
      listRef.current.style.paddingBottom = ''
      listRef.current.style.paddingTop = ''
    }
  }
  // Rows drawn as the view passes are not as tall as the room estimated for them: while the
  // scrollbar is held, the room below the rows, then above, gives or takes the difference. Their
  // flex basis, which stands in for the height set as they are drawn until it is cleared. (A
  // negative margin would not do: the list goes no shorter than where its last box ends.) With the
  // last row drawn there is no room below it: the list's own padding takes its place, as all of it
  // above would push the rows out of the view.
  const keepHeight = (el: HTMLElement) => {
    // What the padding was given goes to the room below once there is one, before anything is laid out
    // without it: the list shorter for a moment would move the view.
    const given = el.style.paddingBottom ? parseFloat(el.style.paddingBottom) - heldPadding.current : 0
    const below = afterRef.current
    if (below && given > 0) {
      below.style.flexBasis = `${below.offsetHeight + given}px`
      el.style.paddingBottom = ''
    }
    let off = heldHeight.current - el.scrollHeight
    if (!below && off) {
      const next = Math.max(0, given + off)
      el.style.paddingBottom = `${heldPadding.current + next}px`
      off -= next - given
    }
    for (const room of [afterRef.current, beforeRef.current]) {
      if (!room || !off) continue
      const was = room.offsetHeight
      const next = Math.max(0, was + off)
      room.style.flexBasis = `${next}px`
      off -= next - was
    }
  }
  // Moves the rooms so that the pinned row is where it was on the screen, however far the view has
  // been scrolled since, the list as tall as before. With the first row drawn there is no room above
  // it: the list's own padding takes its place, as at the bottom (see keepHeight). Without it, rows
  // drawn shorter than estimated left the pinned row above the view, and only empty room in it.
  const pin = (el: HTMLElement) => {
    if (!pinned.current) return
    const room = beforeRef.current
    const given = el.style.paddingTop ? parseFloat(el.style.paddingTop) - heldPaddingTop.current : 0
    // What the padding was given goes to the room above once there is one; the rows stay where they are.
    if (room && given > 0) {
      room.style.flexBasis = `${room.offsetHeight + given}px`
      el.style.paddingTop = ''
    }
    // The pinned row gone with the items it was among (another part took their place): the first
    // drawn takes over. One still among them is about to be drawn (see the effect on `landed`).
    if (onPage[0] && !blocks.some((b) => blockKey(b) === pinned.current!.key)) pinned.current = { key: blockKey(onPage[0]), offset: 0 }
    const at = pinned.current
    const index = onPage.findIndex((b) => blockKey(b) === at.key)
    const block = index < 0 ? undefined : blockElement(index)
    if (!block) return
    const off = block.offsetTop - el.scrollTop - at.offset
    if (Math.abs(off) < 1) return
    if (room) room.style.flexBasis = `${Math.max(0, room.offsetHeight - off)}px`
    else el.style.paddingTop = `${heldPaddingTop.current + Math.max(0, given - off)}px`
    keepHeight(el)
  }
  // The first row on the screen as the view stood at `top`, to pin there.
  const rowOnScreen = (el: HTMLElement, top: number) => {
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      if (!row || row.offsetTop >= top + el.clientHeight) return null
      if (row.offsetTop + row.offsetHeight > top) return { key: blockKey(onPage[i]!), offset: row.offsetTop - top }
    }
    return null
  }
  // The scrollbar held, and moved to `el.scrollTop`: the rows for that place are shown in the view,
  // pinned there. Those of a part not read come a moment later (see the effect on `landed`); the
  // rows on the screen (as it stood at `from`) stay until then.
  const scrub = (el: HTMLElement, from: number) => {
    stick.current = false
    setAtEnd(false)
    const top = el.scrollTop
    const unreadThere = unreadAt(top, el.scrollHeight)
    if (unreadThere) {
      // With none on the screen (the view left the rows before they could be pinned): the first drawn.
      pinned.current ??= rowOnScreen(el, from) ?? (onPage[0] ? { key: blockKey(onPage[0]), offset: 0 } : null)
      pin(el)
      goToUnread(unreadThere.where, unreadThere.into)
      return
    }
    if (landing.current) {
      dropPart(conversationFor(session), landing.current.at)
      landing.current = null
    }
    const index = Math.min(blocks.length - 1, rowAtHeight(tops, top - unreadAbove))
    if (index < 0) return
    pinned.current = { key: blockKey(blocks[index]!), offset: 0 }
    flushSync(() => setRange(windowAround(index)))
    keepViewNow.current()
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
      // The pinned row not drawn yet: its rows first, not those where the view is estimated to be.
      const at = pinned.current ? blocks.findIndex((b) => blockKey(b) === pinned.current!.key) : -1
      if (at >= 0 && (at < start || at >= end)) {
        redraw(() => setRange(windowAround(at)))
        return
      }
      pin(el)
      // The row on the screen stays there as those around it are drawn, at heights other than
      // estimated: going on from where that leaves the view, each drawing would ask for other rows.
      // With none there (the view in room keepHeight added), the row for its place in the whole list.
      if (!pinned.current && blocks.length && !unreadAt(el.scrollTop, el.scrollHeight)) {
        pinned.current = rowOnScreen(el, el.scrollTop)
        if (!pinned.current) {
          const index = Math.min(blocks.length - 1, rowAtHeight(tops, el.scrollTop - unreadAbove))
          pinned.current = { key: blockKey(blocks[index]!), offset: 0 }
          if (index < start || index >= end) {
            redraw(() => setRange(windowAround(index)))
            return
          }
          pin(el)
        }
      }
      fitWindow(el)
      return
    }
    if (stick.current) {
      const top = el.scrollTop
      const bottom = Math.max(0, el.scrollHeight - el.clientHeight)
      if (Math.abs(bottom - top) >= 1) toEnd(el, bottom - top)
      else {
        lastTop.current = top
        followed.current = { session: session.id, height: el.clientHeight }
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
      const want = at.el.offsetTop - at.top
      if (Math.abs(el.scrollTop - want) > 1) {
        el.scrollTop = want
        lastTop.current = el.scrollTop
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
    // Held, the thumb says where to read (see scrub): reading next to the items would only be in its way.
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
      jump.current = held.current ? null : { index, inset }
      redraw(() => setRange(windowAround(index, inset ?? 0)))
      return
    }
    rememberView(noteReading(el))
    fitWindow(el)
  }

  useLayoutEffect(() => {
    const list = listRef.current
    if (!searchMatch || !list) return
    const { blockIndex } = searchMatch
    const key = `${searchMatch.itemId}\n${searchMatch.occurrence}`
    // In a part of a long conversation not read: that part is read, and the match is then here.
    // Not the one shown last, left there as the chat went back to the end: it is not gone back to.
    if (blockIndex < 0) {
      if (key === matchShown.current || searchMatch.at === undefined) return
      matchShown.current = key
      stick.current = false
      setAtEnd(false)
      void readPart(conversationFor(session), searchMatch.at)
      return
    }
    matchShown.current = key
    stick.current = false
    setAtEnd(false)
    // The scrollbar held meanwhile: the match is the row to keep, not the one the thumb was on.
    if (held.current) pinned.current = { key: blockKey(blocks[blockIndex]!), offset: 44 }
    if (blockIndex < start || blockIndex >= end) {
      redraw(() => setRange(windowAround(blockIndex)))
      return
    }
    const block = blockElement(blockIndex - start)
    const message = block?.matches('[data-chat-find-current]') ? block : block?.querySelector<HTMLElement>('[data-chat-find-current]')
    if (!message) return
    const range = rangeOfChatMatch(message, searchMatch)
    if (range && globalThis.CSS?.highlights) CSS.highlights.set('chat-find', new Highlight(range))
    const target = range?.getBoundingClientRect() ?? message.getBoundingClientRect()
    list.scrollTop += target.top - list.getBoundingClientRect().top - 44
    lastTop.current = list.scrollTop
    rememberView(noteReading(list))
    fitWindow(list)
    return () => { globalThis.CSS?.highlights?.delete('chat-find') }
  }, [searchMatch, start, end])

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (!loaded || el.scrollTop === lastTop.current) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    const movedUp = el.scrollTop < lastTop.current - 1
    const from = lastTop.current
    lastTop.current = el.scrollTop
    // Held in a long conversation read in part: the thumb says where, and the rows stay on the screen.
    if (held.current && (unreadAbove > 0 || unreadBelow > 0)) {
      if (!near) {
        scrub(el, from)
        return
      }
      // Dragged to the end: the rows there, not those pinned on the way.
      if (pinned.current) {
        pinned.current = null
        roomsAsDrawn()
        keepHeight(el)
      }
    }
    // Held, with the whole conversation read: the rows pass as the thumb moves, and the one now on
    // the screen stays there as others are drawn (see keepView).
    else if (held.current) pinned.current = rowOnScreen(el, el.scrollTop)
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
    if (stick.current && !near && !movedUp && !held.current) {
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
  // Let go of the scrollbar: what is in view now is what is read, and kept in place again.
  const letGo = useRef(() => {})
  letGo.current = () => {
    const el = listRef.current
    const wasPinned = pinned.current
    pinned.current = null
    // Let go before the part for the thumb's place came: the view goes there as it comes, not back
    // to the rows kept on the screen meanwhile.
    const unreadThere = el && wasPinned ? unreadAt(el.scrollTop, el.scrollHeight) : null
    if (unreadThere) {
      reading.current = []
      jump.current = null
      goToUnread(unreadThere.where, unreadThere.into)
    } else if (el && loaded && !stick.current) readAtScroll(el)
    roomsAsDrawn()
    keepViewNow.current()
    setLetGoes((n) => n + 1)
  }
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    // On its scrollbar: the list itself, right of what it shows.
    if (e.button !== 0 || e.target !== el || e.nativeEvent.offsetX < el.clientWidth) return
    held.current?.()
    heldHeight.current = el.scrollHeight
    heldPadding.current = parseFloat(getComputedStyle(el).paddingBottom) || 0
    heldPaddingTop.current = parseFloat(getComputedStyle(el).paddingTop) || 0
    const up = () => {
      held.current?.()
      letGo.current()
    }
    // The button let go outside the window may not be heard of: seen at the next move without it.
    const move = (m: globalThis.MouseEvent) => {
      if (!(m.buttons & 1)) up()
    }
    window.addEventListener('mouseup', up, true)
    window.addEventListener('mousemove', move, true)
    window.addEventListener('blur', up)
    held.current = () => {
      held.current = null
      window.removeEventListener('mouseup', up, true)
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('blur', up)
    }
  }
  return { listRef, beforeRef, afterRef, atEnd, followLatest, onScroll, onMouseDown, start, end, onPage, spaceAbove, spaceBelow, unreadAbove, unreadBelow }
}
