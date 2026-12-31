// The marks at the right of a chat, one for each message the person sent, and the list of them that
// opens from there: pressing one goes to it (see shared/messageRail.ts).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline'
import { RAIL_MARK_PX, RAIL_MIN_MESSAGES, RAIL_MIN_WIDTH, railMarks, railItem, railLength, railReader, railRows, type RailItem, type RailList, type RailRow } from '../../shared/messageRail'
import { t } from './i18n'

/** How long the pointer rests on the marks before the list opens: one passing by, to the scrollbar, opens nothing. */
const OPEN_DELAY_MS = 350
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
  const rows = useMemo(() => (open && shown && blocks ? railRows(items, blocks) : null), [open, shown, items, blocks])
  if (!shown) return null
  return <Marks count={count} active={active} height={height} rows={rows} setOpen={setOpen} pick={pick} />
})

const Marks = memo(function Marks({ count, active, height, rows, setOpen, pick }: {
  count: number
  active: number
  height: number
  /** The messages of the list while it is open. */
  rows: RailRow[] | null
  setOpen: (open: boolean) => void
  pick: (i: number) => void
}) {
  const open = rows !== null
  const listBox = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const resting = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(resting.current), [])
  // Opened, the list shows the message being read.
  useLayoutEffect(() => {
    const box = listBox.current
    const row = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !row) return
    box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
  }, [open])

  const buttons = () => [...(listBox.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  const picked = (i: number) => {
    window.clearTimeout(resting.current)
    pick(i)
  }
  const marks = railMarks(count, Math.floor((height * 0.7) / RAIL_MARK_PX), active)
  const tall = marks.length * RAIL_MARK_PX + RAIL_PAD * 2
  // All the marks in one path and the one being read in another: a few elements, however many marks,
  // and edges kept on whole pixels at any zoom.
  const line = (place: number, from: number, width: number) => `M${from} ${RAIL_PAD + place * RAIL_MARK_PX + (RAIL_MARK_PX - 2) / 2}h${width}v2h-${width}z`
  const at = marks.indexOf(active)
  return (
    <div className="chat-rail-anchor">
      <div
        className="chat-rail"
        style={{ top: Math.round((height - tall) / 2) }}
        onPointerEnter={() => {
          window.clearTimeout(resting.current)
          resting.current = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS)
        }}
        onPointerLeave={() => {
          window.clearTimeout(resting.current)
          setOpen(false)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            // Only the list closes: the agent goes on.
            e.preventDefault()
            e.stopPropagation()
            close()
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const all = buttons()
            const from = all.indexOf(document.activeElement as HTMLButtonElement)
            const next = from < 0 ? active : Math.max(0, Math.min(all.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)))
            all[next]?.focus()
            setOpen(true)
          }
        }}
      >
        <button
          ref={button}
          className="chat-rail-marks"
          style={{ height: tall }}
          aria-label={t('Your messages')}
          aria-expanded={open}
          onClick={(e) => {
            // Pressed on a mark, its message is gone to; from the keyboard, or between the marks, the list opens.
            const place = e.detail === 0 ? -1 : Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top - RAIL_PAD) / RAIL_MARK_PX)
            const i = marks[place]
            if (i === undefined) setOpen(true)
            else picked(i)
          }}
        >
          <svg width="24" height={tall} viewBox={`0 0 24 ${tall}`} aria-hidden="true">
            <path d={marks.map((_, place) => line(place, 8, 8)).join('')} />
            {at >= 0 && <path className="on" d={line(at, 4, 16)} />}
          </svg>
        </button>
        {rows && (
          <div className="chat-rail-list" ref={listBox} style={{ maxHeight: height * 0.8 }}>
            {rows.map((item, i) => (
              <button key={item.key} aria-current={i === active ? 'true' : undefined} onClick={() => picked(i)}>
                <span>{item.text || t('Pasted image {n}', { n: 1 })}</span>
                {item.reply && <small>{item.reply}</small>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
