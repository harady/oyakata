import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'

export function PaneTabStrip({ ids, selected, renderTab, end }: {
  ids: readonly string[]
  selected: string | null
  renderTab: (id: string, index: number) => ReactNode
  end: ReactNode
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [overflow, setOverflow] = useState(false)
  const order = JSON.stringify(ids)

  useLayoutEffect(() => {
    const row = rowRef.current!
    const left = previous.current!
    const right = next.current!
    const updateButtons = () => {
      left.disabled = row.scrollLeft <= 1
      right.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1
    }
    const layout = () => {
      // Include the space the arrows would give back when deciding whether they are needed.
      setOverflow(row.scrollWidth > row.clientWidth + left.offsetWidth + right.offsetWidth + 1)
      const tab = row.querySelector('.tab[aria-selected="true"]')
      if (tab) {
        const bounds = row.getBoundingClientRect()
        const rect = tab.getBoundingClientRect()
        if (rect.left < bounds.left) row.scrollLeft += rect.left - bounds.left
        else if (rect.right > bounds.right) row.scrollLeft += rect.right - bounds.right
      }
      updateButtons()
    }
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || row.scrollWidth <= row.clientWidth) return
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : 1
      row.scrollLeft += delta * unit
      event.preventDefault()
    }
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(row)
    for (const slot of row.children) observer.observe(slot)
    row.addEventListener('scroll', updateButtons)
    row.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', updateButtons)
      row.removeEventListener('wheel', wheel)
    }
  }, [order, selected, overflow])

  const move = (direction: number) => {
    const row = rowRef.current!
    row.scrollBy({ left: direction * Math.max(88, row.clientWidth * 0.75) })
  }
  return (
    <div className="pane-tabs">
      <button type="button" className="tab-scroll" hidden={!overflow} ref={previous} onClick={() => move(-1)}
        aria-label={t('Scroll tabs left')} title={t('Scroll tabs left')}>‹</button>
      <div className="tab-row" ref={rowRef} role="tablist" aria-label={t('Sessions in this pane')}>
        {ids.map((id, index) => <div className="tab-slot" role="presentation" key={id}>{renderTab(id, index)}</div>)}
      </div>
      <button type="button" className="tab-scroll" hidden={!overflow} ref={next} onClick={() => move(1)}
        aria-label={t('Scroll tabs right')} title={t('Scroll tabs right')}>›</button>
      {end}
    </div>
  )
}
