// A tab dragged over a workbench in the sidebar: the row lights up and says that holding still opens it,
// and after a moment it does. Passing over a row, or letting go before that, does nothing.
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { DRAG_TYPE } from './appTypes'
import { t } from './i18n'

/** How long a tab is held over a workbench until it opens. */
export const HOLD_MS = 350

/** `open`: opens a workbench under the tab dragged; undefined while none that can leave is. `ahead`: see DragSource. */
export function useTabHold(open: ((id: string) => void) | undefined, ahead = 0) {
  const [over, setOver] = useState<string | null>(null)
  const held = useRef<{ id: string; timer: number } | null>(null)
  const says = useRef<HTMLDivElement>(null)
  const at = useRef({ x: 0, y: 0 })
  const latest = useRef(open)
  latest.current = open
  const stop = () => {
    if (held.current) clearTimeout(held.current.timer)
    held.current = null
    setOver(null)
  }
  const place = () => {
    if (!says.current) return
    says.current.style.left = `${at.current.x + ahead + 6}px`
    says.current.style.top = `${at.current.y}px`
  }
  useLayoutEffect(place, [over])
  const dragging = !!open
  useEffect(() => {
    if (!dragging) stop()
    return stop
  }, [dragging])
  return {
    /** The workbench a tab is held over. */
    over,
    /** The pointer is over a workbench's row; whether the row takes what is dragged. */
    onOver: (e: DragEvent, id: string): boolean => {
      if (!open || !e.dataTransfer.types.includes(DRAG_TYPE)) return false
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      at.current = { x: e.clientX, y: e.clientY }
      if (held.current?.id === id) {
        place()
        return true
      }
      if (held.current) clearTimeout(held.current.timer)
      held.current = {
        id,
        timer: window.setTimeout(() => {
          stop()
          latest.current?.(id)
        }, HOLD_MS),
      }
      setOver(id)
      return true
    },
    onLeave: (id: string) => {
      if (held.current?.id === id) stop()
    },
    /** What to do, beside what is dragged. */
    note: over && createPortal(<div ref={says} className="drop-zone-says tab-hold-says">{t('Hold to open')}</div>, document.body),
  }
}
