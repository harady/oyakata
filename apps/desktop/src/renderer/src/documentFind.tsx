import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { t } from './i18n'

const HIGHLIGHT = 'document-find'
const MATCH_LIMIT = 1000
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, pre, li, td, th'

/** Read rendered words, keeping an occurrence that spans inline formatting in one range. */
function matchedRanges(root: Element, query: string): Range[] {
  if (!query.trim()) return []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: { node: Text; offset: number }[] = []
  let block: Element | null = null
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.length || node.parentElement?.closest('.diagram')) continue
    const container = node.parentElement?.closest(BLOCKS) ?? root
    if (block && block !== container) text += '\n'
    block = container
    parts.push({ node, offset: text.length })
    text += node.data
  }
  const term = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'giu')
  const matches: Range[] = []
  let first = 0
  let last = 0
  for (const hit of text.matchAll(term)) {
    const start = hit.index
    const end = start + hit[0].length
    while (parts[first] && parts[first]!.offset + parts[first]!.node.length <= start) first++
    last = Math.max(last, first)
    while (parts[last] && parts[last]!.offset + parts[last]!.node.length < end) last++
    const a = parts[first]
    const b = parts[last]
    if (!a || !b || a.offset > start || b.offset >= end) continue
    const range = new Range()
    range.setStart(a.node, start - a.offset)
    range.setEnd(b.node, end - b.offset)
    matches.push(range)
    if (matches.length >= MATCH_LIMIT) break
  }
  return matches
}

export function DocumentFind({ body, viewport, request, revision, onClose }: {
  body: RefObject<HTMLDivElement | null>
  viewport: RefObject<HTMLElement | null>
  request: number
  revision: string
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [matches, setMatches] = useState<Range[]>([])
  useLayoutEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [request])
  useLayoutEffect(() => {
    const content = body.current?.querySelector(':scope > .md')
    setMatches(content ? matchedRanges(content, query) : [])
  }, [body, query, revision])
  const selected = Math.min(index, matches.length - 1)
  const active = matches[selected]
  useLayoutEffect(() => {
    if (!active || !viewport.current) return
    const pane = viewport.current
    const rect = active.getBoundingClientRect()
    const edge = pane.getBoundingClientRect()
    if (rect.top < edge.top || rect.bottom > edge.bottom) pane.scrollTop += rect.top - edge.top - pane.clientHeight / 3
    const highlights = CSS.highlights
    const painted = highlights.get(HIGHLIGHT) ?? new Highlight()
    painted.add(active)
    highlights.set(HIGHLIGHT, painted)
    return () => {
      painted.delete(active)
      if (!painted.size && highlights.get(HIGHLIGHT) === painted) highlights.delete(HIGHLIGHT)
    }
  }, [active, viewport])
  const step = (direction: number) => {
    if (matches.length) setIndex((selected + direction + matches.length) % matches.length)
  }
  return (
    <div className="terminal-search document-find" role="search" onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }}>
      <input ref={input} type="search" aria-label={t('Find in preview')} value={query} spellCheck={false}
        onChange={(event) => { setQuery(event.target.value); setIndex(0) }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }} />
      <span className="ts-count" aria-live="polite">{query.trim() ? active ? `${selected + 1} / ${matches.length}` : t('No results') : ''}</span>
      <button className="mini" aria-label={t('Previous match')} disabled={!active} onClick={() => step(-1)}>↑</button>
      <button className="mini" aria-label={t('Next match')} disabled={!active} onClick={() => step(1)}>↓</button>
      <button className="mini" aria-label={t('Close')} onClick={onClose}>×</button>
    </div>
  )
}
