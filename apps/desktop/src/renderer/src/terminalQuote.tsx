// "Add to chat" beside text selected in a terminal, as beside a selection in a reply, a file or a
// document. It is shown only while something is selected, and takes no key or mouse press the
// terminal would get: copying with Ctrl+C and programs that take the mouse work as before.
import { useEffect, useState } from 'react'
import { t } from './i18n'
import { entries } from './terminalState'
import { onTerminalSelection } from './terminalDrawing'

/** The most that is quoted from one selection (a whole scrollback can be selected). */
const MAX_QUOTED = 20000
/** Height of the offer, and its gap from the selection. */
const OFFER_HEIGHT = 26
const OFFER_GAP = 4

interface Offer {
  top: number
  left: number
}

/**
 * Where the offer goes (in the window) for a session's selection, or null. Only the selection's
 * place is read, never its text, as this runs at each scroll: the text is read when it is quoted.
 */
function offerPlace(sessionId: string): Offer | null {
  const d = entries.get(sessionId)?.drawing
  if (!d || !d.opened || !d.host.isConnected || !d.term.hasSelection()) return null
  const position = d.term.getSelectionPosition()
  const screen = d.host.querySelector('.xterm-screen')
  if (!position || !screen) return null
  const box = screen.getBoundingClientRect()
  // Not drawn (another tab is shown, or the pane is closed).
  if (!box.width || !box.height || !d.term.rows || !d.term.cols) return null
  const cellHeight = box.height / d.term.rows
  const cellWidth = box.width / d.term.cols
  const viewTop = d.term.buffer.active.viewportY
  const first = position.start.y - viewTop
  const last = position.end.y - viewTop
  // Out of view altogether.
  if (last < 0 || first >= d.term.rows) return null
  const clampLeft = (x: number) => Math.max(box.left + 8, Math.min(x, box.right - 130))
  // Below the last line when it is in view and fits, else above the first line.
  if (last < d.term.rows && box.top + (last + 1) * cellHeight + OFFER_GAP + OFFER_HEIGHT <= box.bottom) {
    return { top: box.top + (last + 1) * cellHeight + OFFER_GAP, left: clampLeft(box.left + position.end.x * cellWidth) }
  }
  if (first >= 0 && box.top + first * cellHeight - OFFER_GAP - OFFER_HEIGHT >= box.top) {
    return { top: box.top + first * cellHeight - OFFER_GAP - OFFER_HEIGHT, left: clampLeft(box.left + position.start.x * cellWidth) }
  }
  // The selection fills the screen (all of it, or from its first row to its last): in its corner.
  return { top: box.bottom - OFFER_GAP - OFFER_HEIGHT, left: clampLeft(box.right) }
}

/** The text selected in a session's terminal as it is now, cut at the most that is quoted. */
function selectedText(sessionId: string): string {
  const text = entries.get(sessionId)?.drawing?.term.getSelection() ?? ''
  return text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}\n…` : text
}

/**
 * Offers to quote what is selected in a session's terminal. Seen once the mouse is let go (it
 * follows the selection while the terminal scrolls or moves), and gone when the selection is cleared.
 */
export function TerminalQuoteOffer(props: { sessionId: string; onQuote: (text: string) => void }) {
  const { sessionId } = props
  const [offer, setOffer] = useState<Offer | null>(null)
  useEffect(() => {
    let pressed = false
    let settle: ReturnType<typeof setTimeout> | undefined
    const place = () => {
      const next = pressed ? null : offerPlace(sessionId)
      // Scrolling output moves nothing most of the time: no new render for the same place.
      setOffer((now) => (now && next && now.top === next.top && now.left === next.left ? now : next))
    }
    // The terminal's size or place changes with the window and when a divider between panes is moved.
    const watch = new ResizeObserver(place)
    let watched: Element | null = null
    const follow = () => {
      const host = entries.get(sessionId)?.drawing?.host ?? null
      if (host === watched) return
      if (watched) watch.unobserve(watched)
      watched = host
      if (host) watch.observe(host)
    }
    const read = () => {
      follow()
      place()
    }
    const down = (e: MouseEvent) => {
      const host = entries.get(sessionId)?.drawing?.host
      if (!host || !(e.target instanceof Node) || !host.contains(e.target)) return
      pressed = true
      setOffer(null)
    }
    const up = () => {
      if (!pressed) return
      pressed = false
      // The selection settles after mouseup; read it once it has.
      clearTimeout(settle)
      settle = setTimeout(read, 0)
    }
    document.addEventListener('mousedown', down, true)
    document.addEventListener('mouseup', up, true)
    window.addEventListener('resize', read)
    const stop = onTerminalSelection(sessionId, read)
    read()
    return () => {
      clearTimeout(settle)
      document.removeEventListener('mousedown', down, true)
      document.removeEventListener('mouseup', up, true)
      window.removeEventListener('resize', read)
      watch.disconnect()
      stop()
    }
  }, [sessionId])
  if (!offer) return null
  return (
    <button
      type="button"
      className="quote-selection quote-selection-fixed"
      style={{ top: offer.top, left: offer.left }}
      // Pressing must not clear the selection or take the keyboard from the terminal.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        props.onQuote(selectedText(sessionId))
        entries.get(sessionId)?.drawing?.term.clearSelection()
      }}
    >
      {t('Add to chat')}
    </button>
  )
}
