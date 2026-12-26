// "Add to chat" beside text selected in an agent's reply: which selection can be quoted, and where
// the offer goes.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { t } from './i18n'

function QuoteIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="currentColor">
      <path d="M2 9.5C2 6.6 3.6 4.6 6.2 4l.5 1.1C5.3 5.6 4.6 6.6 4.5 7.6H6.5V12H2V9.5zm7.5 0c0-2.9 1.6-4.9 4.2-5.5l.5 1.1c-1.4.5-2.1 1.5-2.2 2.5H14V12H9.5V9.5z" />
    </svg>
  )
}

/** Text selected in an agent's reply, and where its offer goes in that reply. */
interface QuotableSelection {
  text: string
  reply: HTMLElement
  top: number
  left: number
}

/** Height of the offer, and its gap from the selection. */
const OFFER_HEIGHT = 26
const OFFER_GAP = 4

/**
 * The selection, when it lies within one of the agent's replies in the list. Tool calls,
 * the user's own messages and notices are not quoted. A triple click ends its range at the
 * start of the next block, so what lies outside the reply may be blank; the selection is
 * then narrowed to the reply. Null while the selection is scrolled out of view.
 */
function readQuotableSelection(list: HTMLElement, chat: HTMLElement, mayNarrow: boolean): QuotableSelection | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0)
  const replyOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('[data-quotable]') ?? null
  // The reply the selection is in, once what lies outside it (if anything) is only blank.
  // Either end may be the one in a reply: a selection can start at the very end of one
  // reply, or end at the start of the next block.
  const visible = (r: Range) => r.toString().replace(/\s+/g, '')
  const candidates = [replyOf(range.startContainer), replyOf(range.endContainer)].filter((r): r is Element => r !== null && list.contains(r))
  for (const reply of new Set(candidates)) {
    const inside = document.createRange()
    inside.selectNodeContents(reply)
    const startsBefore = range.compareBoundaryPoints(Range.START_TO_START, inside) < 0
    const endsAfter = range.compareBoundaryPoints(Range.END_TO_END, inside) > 0
    if (!startsBefore) inside.setStart(range.startContainer, range.startOffset)
    if (!endsAfter) inside.setEnd(range.endContainer, range.endOffset)
    if (!startsBefore && !endsAfter) return offerFor(selection, range, reply as HTMLElement, list, chat)
    if (inside.collapsed || visible(range) !== visible(inside) || !visible(inside)) continue
    // Narrowed (never while the mouse is down or the list scrolls), the selection changes
    // again and is read once more.
    if (mayNarrow) {
      selection.removeAllRanges()
      selection.addRange(inside)
    }
    return null
  }
  return null
}

/** Where the offer goes for a selection inside one reply, or null when it is out of view. */
function offerFor(selection: Selection, range: Range, reply: HTMLElement, list: HTMLElement, chat: HTMLElement): QuotableSelection | null {
  const text = selection.toString()
  if (!text.trim()) return null
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects[rects.length - 1] ?? first
  const box = chat.getBoundingClientRect()
  const view = list.getBoundingClientRect()
  // Below the last line when it fits in the list's visible part, else above the first line. The
  // button to the latest is over the bottom of the list, and would cover it.
  const floor = chat.querySelector('.chat-latest')?.getBoundingClientRect().top ?? view.bottom
  let top: number
  if (last.bottom >= view.top && last.bottom + OFFER_GAP + OFFER_HEIGHT <= floor) top = last.bottom + OFFER_GAP
  else if (first.top <= view.bottom && first.top - OFFER_GAP - OFFER_HEIGHT >= view.top) top = first.top - OFFER_GAP - OFFER_HEIGHT
  else return null
  const right = top > last.bottom - 1 ? last.right : first.left
  const at = reply.getBoundingClientRect()
  return { text, reply, top: top - at.top, left: box.left + Math.max(8, Math.min(right - box.left, box.width - 130)) - at.left }
}

/** Whether the offer already stands where it should, as it does while its reply scrolls. */
function samePlace(a: QuotableSelection, b: QuotableSelection): boolean {
  return a.reply === b.reply && a.text === b.text && Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1
}

/**
 * Follows the selection in the conversation: offered once the mouse is let go (or the
 * selection is made with the keyboard), and gone when it is cleared, leaves a reply or
 * is scrolled out of view.
 */
function useQuotableSelection(listRef: RefObject<HTMLDivElement | null>, chatRef: RefObject<HTMLDivElement | null>, enabled: boolean): QuotableSelection | null {
  const [found, setFound] = useState<QuotableSelection | null>(null)
  useEffect(() => {
    if (!enabled) {
      setFound(null)
      return
    }
    let pressed = false
    let settle: ReturnType<typeof setTimeout> | undefined
    const read = (mayNarrow: boolean) => {
      const list = listRef.current
      const chat = chatRef.current
      const next = list && chat ? readQuotableSelection(list, chat, mayNarrow) : null
      setFound((now) => (now && next && samePlace(now, next) ? now : next))
    }
    const down = () => {
      pressed = true
    }
    const up = () => {
      pressed = false
      // The selection settles after mouseup; read it once it has.
      clearTimeout(settle)
      settle = setTimeout(() => read(true), 0)
    }
    const changed = () => {
      if (pressed) setFound(null)
      else read(true)
    }
    // The offer scrolls with its reply; read again for when it no longer fits where it is. A drag
    // that scrolls the list shows none.
    const scrolled = () => {
      if (pressed) setFound(null)
      else read(false)
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('mouseup', up)
    document.addEventListener('selectionchange', changed)
    const list = listRef.current
    list?.addEventListener('scroll', scrolled)
    return () => {
      clearTimeout(settle)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('mouseup', up)
      document.removeEventListener('selectionchange', changed)
      list?.removeEventListener('scroll', scrolled)
    }
  }, [listRef, chatRef, enabled])
  return found
}

/**
 * "Add to chat" beside text selected in a reply. It is put in the reply itself, so that it
 * scrolls with the text in the same frame. Its own component, so reading the selection again
 * redraws only the offer, not the conversation.
 */
export function QuoteOffer(props: {
  listRef: RefObject<HTMLDivElement | null>
  chatRef: RefObject<HTMLDivElement | null>
  enabled: boolean
  onQuote: (text: string) => void
  /** Asks about the selection in a side question; none where the chat has no such frame. */
  onAside?: (text: string) => void
}) {
  const selected = useQuotableSelection(props.listRef, props.chatRef, props.enabled)
  const offer = useRef<HTMLSpanElement>(null)
  // Kept inside the list, which would otherwise scroll sideways to it.
  useLayoutEffect(() => {
    const el = offer.current
    const list = props.listRef.current
    if (!selected || !el || !list) return
    el.style.left = `${selected.left}px`
    const over = el.getBoundingClientRect().right - (list.getBoundingClientRect().left + list.clientWidth - 8)
    if (over > 0) el.style.left = `${selected.left - over}px`
  }, [selected, props.listRef])
  if (!selected) return null
  // Pressing must not clear the selection before the click reads it.
  const keepSelection = (e: { preventDefault: () => void }) => e.preventDefault()
  return createPortal(
    <span ref={offer} className="quote-offer" style={{ top: selected.top }}>
      <button type="button" className="quote-selection" onMouseDown={keepSelection} onClick={() => props.onQuote(selected.text)}>
        <QuoteIcon />
        {t('Add to chat')}
      </button>
      {props.onAside && (
        <button type="button" className="quote-selection" onMouseDown={keepSelection} onClick={() => props.onAside?.(selected.text)}>
          {t('Ask in side chat')}
        </button>
      )}
    </span>,
    selected.reply,
  )
}
