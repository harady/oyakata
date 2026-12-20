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
  text: string
  top: number
  left: number
}

/** The selection of a session's terminal and where its offer goes (in the window), or null. */
function readOffer(sessionId: string): Offer | null {
  const d = entries.get(sessionId)?.drawing
  if (!d || !d.opened || !d.host.isConnected || !d.term.hasSelection()) return null
  const text = d.term.getSelection()
  const position = d.term.getSelectionPosition()
  const screen = d.host.querySelector('.xterm-screen')
  if (!text.trim() || !position || !screen) return null
  const box = screen.getBoundingClientRect()
  // Not drawn (another tab is shown, or the pane is closed).
  if (!box.width || !box.height || !d.term.rows || !d.term.cols) return null
  const cellHeight = box.height / d.term.rows
  const cellWidth = box.width / d.term.cols
  const top = d.term.buffer.active.viewportY
  const first = position.start.y - top
  const last = position.end.y - top
  // Below the last line when it is in view and fits, else above the first line.
  let at: number
  let x: number
  if (last >= 0 && last < d.term.rows && box.top + (last + 1) * cellHeight + OFFER_GAP + OFFER_HEIGHT <= box.bottom) {
    at = box.top + (last + 1) * cellHeight + OFFER_GAP
    x = box.left + position.end.x * cellWidth
  } else if (first >= 0 && first < d.term.rows && box.top + first * cellHeight - OFFER_GAP - OFFER_HEIGHT >= box.top) {
    at = box.top + first * cellHeight - OFFER_GAP - OFFER_HEIGHT
    x = box.left + position.start.x * cellWidth
  } else return null
  return { text: text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}\n…` : text, top: at, left: Math.max(box.left + 8, Math.min(x, box.right - 130)) }
}

/**
 * Offers to quote what is selected in a session's terminal. Seen once the mouse is let go (it
 * follows the selection while the terminal scrolls), and gone when the selection is cleared.
 */
export function TerminalQuoteOffer(props: { sessionId: string; onQuote: (text: string) => void }) {
  const { sessionId } = props
  const [offer, setOffer] = useState<Offer | null>(null)
  useEffect(() => {
    let pressed = false
    let settle: ReturnType<typeof setTimeout> | undefined
    const read = () => setOffer(pressed ? null : readOffer(sessionId))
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
        props.onQuote(offer.text)
        entries.get(sessionId)?.drawing?.term.clearSelection()
      }}
    >
      {t('Add to chat')}
    </button>
  )
}
