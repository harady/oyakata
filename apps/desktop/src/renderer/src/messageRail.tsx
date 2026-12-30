// The marks at the right of a chat, one for each message the person sent, and the list of them that
// opens from there: pressing one goes to it (see shared/messageRail.ts).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline'
import { RAIL_MARK_PX, RAIL_MIN_MESSAGES, RAIL_MIN_WIDTH, railMarks, railItem, railLength, railReader, railRows, type RailItem, type RailList, type RailRow } from '../../shared/messageRail'
import { t } from './i18n'

/** How long the pointer rests on the marks before the list opens: one passing by, to the scrollbar, opens nothing. */
const OPEN_DELAY_MS = 350

const NONE: RailList = { own: new Int32Array(0), earlier: 0, loaded: [], later: 0 }

const STILL = () => {}

/** Measuring only: marks that never change, with nothing worked out for them. */
export function MessageRail(props: { listRef: RefObject<HTMLDivElement | null> }) {
  const { listRef } = props
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const list = listRef.current
    if (list) setHeight(list.clientHeight)
  }, [listRef])
  return <Marks count={12} active={11} height={height} rows={null} setOpen={STILL} pick={STILL} />
}

export function MessageRailFull(props: {
  blocks: readonly ChatShown[]
  outline: ChatOutline | undefined
  before: number
  after: number | null
  listRef: RefObject<HTMLDivElement | null>
  /** The chat's row at the top of the view. */
  topRow: () => number
  atEnd: boolean
  onPick: (item: RailItem) => void
}) {
  const { listRef } = props
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [top, setTop] = useState(-1)
  const [open, setOpen] = useState(false)
  const topRow = useRef(props.topRow)
  topRow.current = props.topRow
  // Not a layout effect: the list comes after this in the chat, and is not there yet at that time.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => setSize((was) => (was.width === list.clientWidth && was.height === list.clientHeight ? was : { width: list.clientWidth, height: list.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [listRef])
  const wide = size.width >= RAIL_MIN_WIDTH
  // Only while the chat is wide enough for marks: a growing conversation changes its blocks with every line.
  const [read] = useState(railReader)
  const { blocks, outline, before, after } = props
  const items = useMemo(() => (wide ? read(blocks, outline, before, after) : NONE), [read, wide, blocks, outline, before, after])
  const count = railLength(items)
  const shown = wide && count >= RAIL_MIN_MESSAGES
  useEffect(() => {
    const list = listRef.current
    // At the end, the last message is the one being read: the rows are not measured as a reply comes in.
    if (!list || !shown || props.atEnd) return
    let frame = 0
    const read = () => {
      frame = 0
      setTop(topRow.current())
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
  }, [listRef, shown, props.atEnd, count])

  let active = count - 1
  if (!props.atEnd) {
    const found = items.loaded.findLastIndex((item) => item.index <= top)
    active = found >= 0 ? items.earlier + found : Math.max(0, items.earlier - 1)
  }
  // What a press needs, kept out of what the marks are drawn from: they are drawn again only when
  // those change, not with each line of a reply.
  const latest = useRef({ items, onPick: props.onPick })
  latest.current = { items, onPick: props.onPick }
  const pick = useCallback((i: number) => {
    setOpen(false)
    latest.current.onPick(railItem(latest.current.items, i))
  }, [])
  const rows = useMemo(() => (open && shown ? railRows(items, blocks) : null), [open, shown, items, blocks])
  if (!shown) return null
  return <Marks count={count} active={active} height={size.height} rows={rows} setOpen={setOpen} pick={pick} />
}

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
  return (
    <div className="chat-rail-anchor">
      <div
        className="chat-rail"
        style={{ top: height / 2 }}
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
        <button ref={button} className="chat-rail-marks" aria-label={t('Your messages')} aria-expanded={open} onClick={() => setOpen(true)}>
          {/* Keyed by place: as messages are added, the marks stay the same elements. */}
          {marks.map((i, place) => (
            <span
              key={place}
              className={i === active ? 'on' : undefined}
              onClick={(e) => {
                e.stopPropagation()
                picked(i)
              }}
            />
          ))}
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
