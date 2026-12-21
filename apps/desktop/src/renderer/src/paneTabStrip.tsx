import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { t } from './i18n'

/** A name's longest shared beginning is shared with a neighbor in sorted order. */
export function sharedTitlePrefixes(titles: string[]): Map<string, number> {
  const names = [...new Set(titles)].sort()
  const lengths = new Map<string, number>()
  for (let i = 1; i < names.length; i++) {
    const a = names[i - 1]!
    const b = names[i]!
    let end = 0
    for (const char of a) {
      if (!b.startsWith(char, end)) break
      end += char.length
    }
    // A couple of matching letters still leave the names easy to tell apart.
    if (end < 3) continue
    for (const name of [a, b]) {
      if (end < name.length) lengths.set(name, Math.max(end, lengths.get(name) ?? 0))
    }
  }
  return lengths
}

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

  /**
   * A press beside the box a tab is renamed in closes the box, which is wider than the name: the
   * tabs after it would move from under the pointer before it is let go, and the click would miss.
   * So the box's tab keeps its width till then.
   */
  const keepPlaces = (event: MouseEvent) => {
    const renamed = rowRef.current!.querySelector('.tab-edit')?.closest<HTMLElement>('.tab-slot')
    if (!renamed || renamed.contains(event.target as Node)) return
    renamed.style.flex = `0 0 ${renamed.offsetWidth}px`
    renamed.style.maxWidth = 'none'
    const over = new AbortController()
    const release = () => {
      over.abort()
      // The click comes right after this.
      setTimeout(() => renamed.removeAttribute('style'), 0)
    }
    for (const type of ['mouseup', 'dragend', 'blur']) window.addEventListener(type, release, { signal: over.signal })
  }
  const move = (direction: number) => {
    const row = rowRef.current!
    row.scrollBy({ left: direction * Math.max(88, row.clientWidth * 0.75) })
  }
  return (
    <div className="pane-tabs" onMouseDownCapture={keepPlaces}>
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
