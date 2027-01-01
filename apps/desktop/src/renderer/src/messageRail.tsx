// The marks at the right of a chat, one for each message the person sent, and the list of them that
// opens from there: pressing one goes to it (see shared/messageRail.ts).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline'
import { RAIL_MARK_PX, RAIL_MIN_MESSAGES, RAIL_MIN_WIDTH, headsOf, ownWords, railMarks, railPlaceAt, railItem, railLength, railReader, railRow, wheelSteps, type RailItem, type RailList, type RailRow } from '../../shared/messageRail'
import { t } from './i18n'

/** How long the pointer rests on the marks before the list opens: one passing by, to the scrollbar, opens nothing. */
const OPEN_DELAY_MS = 350
/** How far up or down the pointer goes before it, and not the wheel, says again which message the card shows. */
const WHEEL_KEPT_PX = 12
/** Room above and below the marks. */
const RAIL_PAD = 2

const NONE: RailList = { own: new Int32Array(0), earlier: 0, loaded: [], later: 0 }

/**
 * What the marks of a chat are made from, worked out as it renders: what does not change while only
 * replies grow, so that the marks are not drawn again with each line of one. Only the open list,
 * which shows the start of each answer, is given the blocks.
 */
function useMessageRail(room: boolean, blocks: readonly ChatShown[], outline: ChatOutline | undefined, before: number, after: number | null, topRow: () => number, onPick: (item: RailItem) => void) {
  const [read] = useState(railReader)
  const list = room ? read(blocks, outline, before, after) : NONE
  const [open, setOpen] = useState(false)
  const calls = useRef({ topRow, onPick })
  calls.current = { topRow, onPick }
  const [stable] = useState(() => ({ topRow: () => calls.current.topRow(), onPick: (item: RailItem) => calls.current.onPick(item) }))
  const shownOpen = open && room
  return { list, blocks: shownOpen ? blocks : null, open: shownOpen, setOpen, ...stable }
}

/**
 * The marks of a chat, made only while it is wide enough for them. Its size comes with the frame that
 * first shows the conversation, and they right after: opening a chat does not wait for them, and one
 * left before that has made none. They stand over the room kept beside the text, and move none of it.
 */
export function ChatRail(props: {
  blocks: readonly ChatShown[]
  outline: ChatOutline | undefined
  before: number
  after: number | null
  listRef: RefObject<HTMLDivElement | null>
  topRow: () => number
  atEnd: boolean
  onPick: (item: RailItem) => void
}) {
  const { listRef } = props
  /** The height of the list; null while it is not measured, or too narrow. */
  const [height, setHeight] = useState<number | null>(null)
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(() => setHeight(list.clientWidth >= RAIL_MIN_WIDTH ? list.clientHeight : null))
    observer.observe(list)
    return () => observer.disconnect()
  }, [listRef])
  const rail = useMessageRail(height !== null, props.blocks, props.outline, props.before, props.after, props.topRow, props.onPick)
  return height === null ? null : <MessageRail {...rail} height={height} listRef={listRef} atEnd={props.atEnd} />
}

const MessageRail = memo(function MessageRail(props: {
  list: RailList
  /** The chat's blocks while the list is open; null while it is closed. */
  blocks: readonly ChatShown[] | null
  open: boolean
  setOpen: (open: boolean) => void
  height: number
  listRef: RefObject<HTMLDivElement | null>
  /** The chat's row at the top of the view. */
  topRow: () => number
  atEnd: boolean
  onPick: (item: RailItem) => void
}) {
  const { list: items, blocks, open, setOpen, height, listRef, topRow, onPick } = props
  const [top, setTop] = useState(-1)
  const count = railLength(items)
  const shown = count >= RAIL_MIN_MESSAGES
  useEffect(() => {
    const list = listRef.current
    // At the end, the last message is the one being read: the rows are not measured as a reply comes in.
    if (!list || !shown || props.atEnd) return
    let frame = 0
    const read = () => {
      frame = 0
      setTop(topRow())
    }
    const heard = () => {
      frame ||= requestAnimationFrame(read)
    }
    heard()
    list.addEventListener('scroll', heard, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      list.removeEventListener('scroll', heard)
    }
  }, [listRef, shown, props.atEnd, count, topRow])

  let active = count - 1
  if (!props.atEnd) {
    const found = items.loaded.findLastIndex((item) => item.index <= top)
    active = found >= 0 ? items.earlier + found : Math.max(0, items.earlier - 1)
  }
  const pick = useCallback((i: number) => {
    setOpen(false)
    onPick(railItem(items, i))
  }, [items, onPick, setOpen])
  // Open, a message is made as it is shown, each once: the card shows a few, the whole list them all.
  const rowAt = useMemo(() => {
    if (!open || !shown || !blocks) return null
    const heads = headsOf(items.outline)
    const made = new Map<number, RailRow>()
    return (i: number) => {
      let row = made.get(i)
      if (!row) made.set(i, (row = railRow(items, blocks, i, heads)))
      return row
    }
  }, [open, shown, items, blocks])
  if (!shown) return null
  return <Marks count={count} active={active} height={height} rowAt={rowAt} setOpen={setOpen} pick={pick} />
})

/** How many messages the card shows above and below the one pointed at. */
const NEAR = 2
/** How far the card's words come from as it goes to the next message. */
const SLIDE_PX = 6

/** All the list keeps of a message, for the tip of its row. */
function fullText(text: string) {
  const { said, quote } = ownWords(text)
  return !said ? undefined : quote ? `${said}\n> ${quote}` : said
}

/** A message as the card and the list show it: its own words. */
const shownText = (text: string) => ownWords(text).said || t('Pasted image {n}', { n: 1 })

/** A message as the filtered list shows it: the words looked for marked, in its own words or else in what it quotes. */
function listedText(text: string, words: string) {
  const { said, quote } = ownWords(text)
  if (!said) return t('Pasted image {n}', { n: 1 })
  if (!words || said.toLowerCase().includes(words) || !quote.toLowerCase().includes(words)) return withWords(said, words)
  return <span className="quoted">{'> '}{withWords(quote, words)}</span>
}

/** The words looked for marked, and in view in the one line of the list. */
function withWords(text: string, words: string) {
  const at = words ? text.toLowerCase().indexOf(words) : -1
  if (at < 0) return text
  const space = at > 36 ? text.lastIndexOf(' ', at - 12) : -1
  const from = at <= 36 ? 0 : space > 0 ? space + 1 : at - 12
  return (
    <>
      {from > 0 && '…'}
      {text.slice(from, at)}
      <mark className="chat-rail-found">{text.slice(at, at + words.length)}</mark>
      {text.slice(at + words.length)}
    </>
  )
}

const Marks = memo(function Marks({ count, active, height, rowAt, setOpen, pick }: {
  count: number
  active: number
  height: number
  /** A message as the list shows it, while it is open. */
  rowAt: ((i: number) => RailRow) | null
  setOpen: (open: boolean) => void
  pick: (i: number) => void
}) {
  const open = rowAt !== null
  /** Open, a card beside the pointer shows the message it points at; or the whole list, to filter. */
  const [mode, setMode] = useState<'card' | 'list'>('card')
  /** The message the card shows, which a press goes to. */
  const [at, setAt] = useState(active)
  const [query, setQuery] = useState('')
  const railBox = useRef<HTMLDivElement>(null)
  const listBox = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  /** The card's messages, one strip, in the frame that shows them. */
  const view = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  /** The message the card showed last, and how far down the strip the first line of its row was. */
  const shownBefore = useRef<number | null>(null)
  const firstBefore = useRef<number | null>(null)
  /** The wheel is stepping: the card does not get smaller meanwhile. */
  const wheeling = useRef(false)
  const filter = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const resting = useRef<number | undefined>(undefined)
  /** Where the pointer is on the marks, from their top; null while it is not on them. */
  const pointer = useRef<number | null>(null)
  const wheel = useRef(0)
  /** Where the pointer was as the wheel last chose a message: the pointer takes over again only once it has gone up or down from there. */
  const wheeledAt = useRef<number | null>(null)
  /** A press inside the rail is under way: what loses the focus to nothing then is still in it. */
  const pressed = useRef(false)
  useEffect(() => () => window.clearTimeout(resting.current), [])
  useEffect(() => {
    if (open) return
    setMode('card')
    setQuery('')
  }, [open])

  const listing = open && mode === 'list'
  const marks = railMarks(count, Math.floor((height * 0.7) / RAIL_MARK_PX), open && !listing ? at : active)
  const tall = marks.length * RAIL_MARK_PX + RAIL_PAD * 2
  const railTop = Math.round((height - tall) / 2)
  /** The message of the mark under the pointer. */
  const indexAt = (py: number) => marks[railPlaceAt(py, marks.length, RAIL_PAD)]!
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i))
  const openCard = (from: number) => {
    window.clearTimeout(resting.current)
    resting.current = undefined
    setAt(clamp(from))
    setMode('card')
    setOpen(true)
  }
  const now = useRef({ open, listing, at, active, count, openCard, indexAt, clamp })
  now.current = { open, listing, at, active, count, openCard, indexAt, clamp }

  // The wheel on the marks or the card goes from message to message (one a notch), not through the chat.
  // It is listened to only while the pointer is on them: a wheel listener that may stop the scroll makes
  // the page wait for it, so with none the chat scrolls as before, and nothing is done while closed.
  const turned = useRef((e: WheelEvent) => {
    const c = now.current
    if (e.ctrlKey || !e.deltaY || c.listing) return
    e.preventDefault()
    wheel.current += wheelSteps(e, 5)
    const steps = Math.trunc(wheel.current)
    wheel.current -= steps
    if (pointer.current !== null) wheeledAt.current = pointer.current
    wheeling.current = true
    if (!c.open) c.openCard((pointer.current === null ? c.active : c.indexAt(pointer.current)) + steps)
    else if (steps) setAt((a) => c.clamp(a + steps))
  }).current
  const listen = (on: boolean) => {
    const rail = railBox.current
    if (!rail) return
    if (on) rail.addEventListener('wheel', turned, { passive: false })
    else rail.removeEventListener('wheel', turned)
  }
  useEffect(() => () => railBox.current?.removeEventListener('wheel', turned), [turned])

  // The first line of the card's message is level with its mark, within the pane, and the card moves only
  // as the mark does. The rows above it are of one line each, so its top keeps to the mark, and a message of
  // another height changes only its bottom. Its words
  // slide a little from the side they came from, and its place and height follow (see chat.css).
  useLayoutEffect(() => {
    const box = card.current
    const frame = view.current
    const inner = strip.current
    const here = inner?.querySelector<HTMLElement>(':scope > .here')
    if (!box || !frame || !inner || !here) {
      shownBefore.current = firstBefore.current = null
      wheeling.current = false
      return
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // Measured in the strip, apart from the frame that moves: its wrapping does not come back to the height.
    const needed = inner.offsetHeight
    const kept = wheeling.current ? Math.max(needed, frame.offsetHeight) : needed
    const rest = box.offsetHeight - frame.offsetHeight
    frame.style.height = `${kept}px`
    const mark = RAIL_PAD + Math.max(0, marks.indexOf(clamp(at))) * RAIL_MARK_PX + RAIL_MARK_PX / 2
    const said = here.querySelector<HTMLElement>(':scope > .chat-rail-said')
    const line = said ? parseFloat(getComputedStyle(said).lineHeight) : NaN
    const first = said ? said.offsetTop + (Number.isFinite(line) ? line : said.offsetHeight) / 2 : here.offsetTop + here.offsetHeight / 2
    box.style.top = `${Math.round(Math.max(8 - railTop, Math.min(height - railTop - rest - kept - 8, mark - frame.offsetTop - first)))}px`
    const before = shownBefore.current
    shownBefore.current = clamp(at)
    // Rows that came or went above it (at the ends of the marks) move it in the strip: the strip starts as far
    // the other way, so the row does not jump while the card goes to its new place.
    const shift = firstBefore.current === null ? 0 : firstBefore.current - first
    firstBefore.current = first
    if (before === null || still || (before === clamp(at) && !shift)) return
    // The words come a little from the side they were in, from where the last step had got to.
    const going = new DOMMatrixReadOnly(getComputedStyle(inner).transform).m42
    const from = shift + Math.max(-SLIDE_PX, Math.min(SLIDE_PX, going + Math.sign(clamp(at) - before) * SLIDE_PX))
    inner.style.transition = 'none'
    inner.style.transform = `translateY(${from}px)`
    void inner.offsetHeight
    inner.style.transition = ''
    inner.style.transform = ''
  })
  // Opened, the whole list shows the message being read, and is ready to be filtered: in the same
  // frame, so that no key typed right after the press is lost.
  useLayoutEffect(() => {
    const box = listBox.current
    if (!listing || !box) return
    filter.current?.focus({ preventScroll: true })
    const row = box.querySelector<HTMLElement>('[aria-current]')
    if (row) box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
  }, [listing])

  /** Opens the card once the pointer has rested on the marks: one passing by, to the scrollbar, opens nothing. */
  const rest = () => {
    if (now.current.open) return
    window.clearTimeout(resting.current)
    resting.current = window.setTimeout(() => {
      resting.current = undefined
      const py = pointer.current
      if (py !== null) now.current.openCard(now.current.indexAt(py))
    }, OPEN_DELAY_MS)
  }
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  const picked = (i: number) => {
    window.clearTimeout(resting.current)
    resting.current = undefined
    wheeledAt.current = null
    pick(i)
  }
  const showList = () => {
    window.clearTimeout(resting.current)
    resting.current = undefined
    setMode('list')
    setOpen(true)
  }
  const rowsOf = () => [...(listBox.current?.querySelectorAll<HTMLButtonElement>(':scope > button') ?? [])]
  const words = query.trim().toLowerCase()
  const listed = useMemo(() => {
    if (!listing || !rowAt) return null
    const all = Array.from({ length: count }, (_, i) => i)
    return words ? all.filter((i) => rowAt(i).text.toLowerCase().includes(words)) : all
  }, [listing, rowAt, count, words])
  /** What Enter in the filter goes to: the latest of those that match, else the message being read. */
  const chosen = !listed?.length ? -1 : words ? listed[listed.length - 1]! : active
  // Filtered, the list shows where Enter goes.
  useLayoutEffect(() => {
    if (words) listBox.current?.querySelector('[data-chosen]')?.scrollIntoView({ block: 'nearest' })
  }, [words])

  // All the marks in one path and the one being read in another: a few elements, however many marks,
  // and edges kept on whole pixels at any zoom.
  const line = (place: number, from: number, width: number) => `M${from} ${RAIL_PAD + place * RAIL_MARK_PX + (RAIL_MARK_PX - 2) / 2}h${width}v2h-${width}z`
  const lit = marks.indexOf(open && !listing ? at : active)
  const near = (i: number) => {
    const row = rowAt!(i)
    return (
      <button key={row.key} className="near" tabIndex={-1} onClick={() => picked(i)}>
        {shownText(row.text)}
      </button>
    )
  }
  const shownRow = open && !listing ? rowAt!(clamp(at)) : null
  return (
    <div className="chat-rail-anchor">
      <div
        ref={railBox}
        className="chat-rail"
        style={{ top: railTop }}
        onPointerEnter={() => {
          listen(true)
          rest()
        }}
        onPointerLeave={() => {
          listen(false)
          wheel.current = 0
          wheeledAt.current = null
          window.clearTimeout(resting.current)
          resting.current = undefined
          pointer.current = null
          // The card goes with the pointer. The list was asked for, and gets smaller as it is filtered,
          // away from where the pointer was: it stays until Esc, a pick or a press elsewhere.
          if (!now.current.listing) setOpen(false)
        }}
        onPointerDownCapture={() => {
          // The focus goes as the press is taken in, later in the same task.
          pressed.current = true
          window.setTimeout(() => { pressed.current = false })
        }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return
          // Pressed on what takes no focus in it (the list's margin, "No messages match"): it stays, and so does the filter's keyboard.
          if (pressed.current) {
            if (now.current.listing) requestAnimationFrame(() => filter.current?.focus({ preventScroll: true }))
            return
          }
          setOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            // Only the list closes: the agent goes on.
            e.preventDefault()
            e.stopPropagation()
            if (listing && query) setQuery('')
            else close()
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!listing) {
              showList()
              return
            }
            const all = rowsOf()
            const from = all.indexOf(document.activeElement as HTMLButtonElement)
            const next = from < 0 ? Math.max(0, all.findIndex((el) => el.hasAttribute('aria-current'))) : Math.max(0, Math.min(all.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)))
            all[next]?.focus()
          }
        }}
      >
        <button
          ref={button}
          className="chat-rail-marks"
          style={{ height: tall }}
          aria-label={t('Your messages')}
          aria-expanded={open}
          onPointerMove={(e) => {
            if (e.pointerType === 'touch') return
            const py = e.clientY - e.currentTarget.getBoundingClientRect().top
            pointer.current = py
            // Closed by a press, it opens again as the pointer rests on the marks.
            if (!open && resting.current === undefined) rest()
            // Chosen with the wheel, it stays while the pointer goes sideways to the card, though a hand moves it a little up or down.
            const from = wheeledAt.current
            if (from !== null && Math.abs(py - from) < WHEEL_KEPT_PX) return
            wheeledAt.current = null
            wheeling.current = false
            if (open && !listing) setAt(indexAt(py))
          }}
          onClick={(e) => {
            // Pressed, the message the card shows is gone to; from the keyboard, the whole list opens.
            if (e.detail === 0) showList()
            else picked(open && !listing ? at : indexAt(e.clientY - e.currentTarget.getBoundingClientRect().top))
          }}
        >
          <svg width="24" height={tall} viewBox={`0 0 24 ${tall}`} aria-hidden="true">
            <path d={marks.map((_, place) => line(place, 8, 8)).join('')} />
            {lit >= 0 && <path className="on" d={line(lit, 4, 16)} />}
          </svg>
        </button>
        {shownRow && (
          <div className="chat-rail-card" ref={card}>
            <div className="chat-rail-card-view" ref={view}>
              <div className="chat-rail-card-strip" ref={strip}>
                {Array.from({ length: NEAR }, (_, k) => at - NEAR + k).filter((i) => i >= 0).map(near)}
                <button className="here" onClick={() => picked(clamp(at))}>
                  <span className="chat-rail-said">{shownText(shownRow.text)}</span>
                  {shownRow.reply && <small className="chat-rail-reply">{shownRow.reply}</small>}
                </button>
                {Array.from({ length: NEAR }, (_, k) => at + 1 + k).filter((i) => i < count).map(near)}
              </div>
            </div>
            <div className="chat-rail-card-foot">
              <span>{t('{n} of {total}', { n: clamp(at) + 1, total: count })}</span>
              <button className="chat-rail-find" tabIndex={-1} onClick={() => showList()}>{t('Find in your messages')}</button>
            </div>
          </div>
        )}
        {listed && (
          <div className="chat-rail-panel" style={{ maxHeight: height * 0.8 }}>
            <input
              ref={filter}
              className="chat-rail-filter"
              value={query}
              placeholder={t('Filter your messages')}
              aria-label={t('Filter your messages')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && chosen >= 0) {
                  e.preventDefault()
                  picked(chosen)
                }
              }}
            />
            <div className="chat-rail-list" ref={listBox}>
              {listed.map((i) => {
                const item = rowAt!(i)
                return (
                  <button key={item.key} className="chat-rail-row" aria-current={!words && i === active ? 'true' : undefined} data-chosen={words && i === chosen ? '' : undefined} title={fullText(item.text)} onClick={() => picked(i)}>
                    <span className="chat-rail-said">{listedText(item.text, words)}</span>
                    {item.reply && <small className="chat-rail-reply">{item.reply}</small>}
                  </button>
                )
              })}
              {listed.length === 0 && <p className="chat-rail-none">{t('No messages match')}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
})
