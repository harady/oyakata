// The marks at the right of a chat, one for each message the person sent, and the list of them that
// opens from there: pressing one goes to it (see shared/messageRail.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ChatShown } from '@oyakata/core'
import type { ChatOutline } from '../../shared/chatOutline'
import { RAIL_MARK_PX, RAIL_MIN_MESSAGES, RAIL_MIN_WIDTH, ownMessage, railMarks } from '../../shared/messageRail'
import { t } from './i18n'

/** How long the pointer rests on the marks before the list opens: one passing by, to the scrollbar, opens nothing. */
const OPEN_DELAY_MS = 350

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

// Worked out once for each message: the chat's blocks come anew with every line a reply adds.
const heads = new WeakMap<ChatShown, string | null>()

function unreadItems(outline: ChatOutline | undefined, from: number, to: number): RailItem[] {
  const items: RailItem[] = []
  outline?.at.forEach((at, i) => {
    const text = outline.askHead[i]
    if (at >= from && at < to && text !== null && text !== undefined) items.push({ key: `at:${at}`, text, index: -1, at })
  })
  return items
}

function loadedItems(blocks: readonly ChatShown[]): RailItem[] {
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
    } else if (block.kind === 'text' && last) last.reply = block.text.slice(0, 160)
  })
  return items
}

const NONE: readonly RailItem[] = []

/**
 * The person's messages of the whole conversation, only while the chat is wide enough for marks.
 * The parts not read are kept apart from the loaded one: there can be thousands of messages in
 * them, and they stay the same while a reply is written.
 */
function useRailItems({ blocks, outline, before, after }: Conversation, wide: boolean): readonly RailItem[] {
  const earlier = useMemo(() => (wide ? unreadItems(outline, 0, before) : NONE), [wide, outline, before])
  const later = useMemo(() => (wide && after !== null ? unreadItems(outline, after, Infinity) : NONE), [wide, outline, after])
  return useMemo(() => (wide ? earlier.concat(loadedItems(blocks), later) : NONE), [wide, earlier, blocks, later])
}

interface Conversation {
  blocks: readonly ChatShown[]
  outline: ChatOutline | undefined
  before: number
  after: number | null
}

export function MessageRail(props: Conversation & {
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
  const listBox = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const resting = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(resting.current), [])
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
  const items = useRailItems(props, wide)
  const shown = wide && items.length >= RAIL_MIN_MESSAGES
  useEffect(() => {
    const list = listRef.current
    if (!list || !shown) return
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
  }, [listRef, shown, items.length])

  let active = items.length - 1
  if (!props.atEnd) {
    const found = items.findLastIndex((item) => item.index >= 0 && item.index <= top)
    active = found >= 0 ? found : Math.max(0, items.findIndex((item) => item.index >= 0) - 1)
  }
  // Opened, the list shows the message being read.
  useLayoutEffect(() => {
    const box = listBox.current
    const row = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !row) return
    box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
  }, [open])
  if (!shown) return null

  const rows = () => [...(listBox.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  const pick = (item: RailItem) => {
    window.clearTimeout(resting.current)
    setOpen(false)
    props.onPick(item)
  }
  const marks = railMarks(items.length, Math.floor((size.height * 0.7) / RAIL_MARK_PX), active)
  return (
    <div className="chat-rail-anchor">
      <div
        className="chat-rail"
        style={{ top: size.height / 2 }}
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
            const all = rows()
            const from = all.indexOf(document.activeElement as HTMLButtonElement)
            const next = from < 0 ? active : Math.max(0, Math.min(all.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)))
            all[next]?.focus()
            setOpen(true)
          }
        }}
      >
        <button ref={button} className="chat-rail-marks" aria-label={t('Your messages')} aria-expanded={open} onClick={() => setOpen(true)}>
          {marks.map((i) => (
            <span
              key={items[i]!.key}
              className={i === active ? 'on' : undefined}
              onClick={(e) => {
                e.stopPropagation()
                pick(items[i]!)
              }}
            />
          ))}
        </button>
        {open && (
          <div className="chat-rail-list" ref={listBox} style={{ maxHeight: size.height * 0.8 }}>
            {items.map((item, i) => (
              <button key={item.key} aria-current={i === active ? 'true' : undefined} onClick={() => pick(item)}>
                <span>{item.text || t('Pasted image {n}', { n: 1 })}</span>
                {item.reply && <small>{item.reply}</small>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
