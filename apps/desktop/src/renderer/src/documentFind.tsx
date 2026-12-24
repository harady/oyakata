import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { t } from './i18n'

const HIGHLIGHT = 'document-find'
const MATCH_LIMIT = 1000
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, pre, li, td, th'
const COLLAPSIBLE_SPACE = /[ \t\r\n\f]+/g

/** One run in the search text and the original character offsets it was drawn from. */
type TextPart = { node: Text; offset: number; length: number; from: number; to: number }

/** Read rendered words, keeping an occurrence that spans inline formatting in one range. */
function matchedRanges(root: Element, query: string): Range[] {
  if (!query.trim()) return []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const parts: TextPart[] = []
  let block: Element | null = null
  let afterSpace = false
  let text = ''
  const append = (node: Text, from: number, to: number, drawn = node.data.slice(from, to)) => {
    if (!drawn) return
    parts.push({ node, offset: text.length, length: drawn.length, from, to })
    text += drawn
  }
  while (walker.nextNode()) {
    const item = walker.currentNode
    if (item instanceof Element) {
      if (item.localName === 'br' && !item.closest('.diagram')) {
        text += '\n'
        afterSpace = false
      }
      continue
    }
    const node = item as Text
    if (!node.length || node.parentElement?.closest('.diagram, .diff-notes')) continue
    const container = node.parentElement?.closest(BLOCKS) ?? root
    if (block && block !== container) {
      text += '\n'
      afterSpace = false
    }
    block = container
    if (container.localName === 'pre') {
      append(node, 0, node.length)
      afterSpace = false
      continue
    }
    // Prose collapses soft breaks and runs of spaces. Keep the original offsets for the
    // highlight, even when one drawn space came from several characters or two text nodes.
    let from = 0
    for (const space of node.data.matchAll(COLLAPSIBLE_SPACE)) {
      const at = space.index
      const joined = at === 0 && afterSpace
      if (!joined && space[0] === ' ') continue
      append(node, from, at)
      from = at + space[0].length
      if (!joined) append(node, at, from, ' ')
    }
    append(node, from, node.length)
    afterSpace = /[ \t\r\n\f]$/.test(node.data)
  }
  const term = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'giu')
  const matches: Range[] = []
  let first = 0
  let last = 0
  for (const hit of text.matchAll(term)) {
    const start = hit.index
    const end = start + hit[0].length
    while (parts[first] && parts[first]!.offset + parts[first]!.length <= start) first++
    last = Math.max(last, first)
    while (parts[last] && parts[last]!.offset + parts[last]!.length < end) last++
    const a = parts[first]
    const b = parts[last]
    if (!a || !b || a.offset > start || b.offset >= end) continue
    const range = new Range()
    range.setStart(a.node, a.from + start - a.offset)
    range.setEnd(b.node, b.length === b.to - b.from ? b.from + end - b.offset : b.to)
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
      <button className="mini" aria-label={t('Previous match')} title={t('Previous match')} disabled={!active} onClick={() => step(-1)}>↑</button>
      <button className="mini" aria-label={t('Next match')} title={t('Next match')} disabled={!active} onClick={() => step(1)}>↓</button>
      <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={onClose}>×</button>
    </div>
  )
}
