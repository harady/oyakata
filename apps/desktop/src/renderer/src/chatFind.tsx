import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatShown } from '@oyakata/core'
import { t } from './i18n'

export interface ChatFindMatch {
  blockIndex: number
  itemId: string
  occurrence: number
  query: string
}

const patternOf = (query: string) => new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')

/** Search the conversation model, including messages in folded turns and outside the visible window. */
function matchesOf(blocks: readonly ChatShown[], query: string): ChatFindMatch[] {
  if (!query.trim()) return []
  const pattern = patternOf(query)
  const results: ChatFindMatch[] = []
  blocks.forEach((block, blockIndex) => {
    const messages = block.kind === 'turn-steps' ? block.blocks : [block]
    for (const item of messages) {
      if (item.kind !== 'user' && item.kind !== 'text') continue
      let occurrence = 0
      for (const _ of item.text.matchAll(pattern)) results.push({ blockIndex, itemId: item.id, occurrence: occurrence++, query })
    }
  })
  return results
}

/** The selected occurrence in the rendered message, which can span Markdown elements. */
export function rangeOfChatMatch(root: HTMLElement, match: ChatFindMatch): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: { node: Text; offset: number }[] = []
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.length || node.parentElement?.closest('button, .chat-sent-now-label')) continue
    parts.push({ node, offset: text.length })
    text += node.data
  }
  const hit = Array.from(text.matchAll(patternOf(match.query)))[match.occurrence]
  if (!hit) return null
  const start = hit.index
  const end = start + hit[0].length
  const first = parts.find(({ node, offset }) => offset + node.length > start)
  const last = parts.find(({ node, offset }) => offset + node.length >= end)
  if (!first || !last) return null
  const range = new Range()
  range.setStart(first.node, start - first.offset)
  range.setEnd(last.node, end - last.offset)
  return range
}

export function ChatFind(props: {
  blocks: readonly ChatShown[]
  focusRequest: number
  onMatch: (match: ChatFindMatch | null) => void
  onClose: () => void
}) {
  const { onMatch, onClose } = props
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const box = useRef<HTMLInputElement>(null)
  const matches = useMemo(() => matchesOf(props.blocks, query), [props.blocks, query])
  const selected = Math.min(index, matches.length - 1)
  const active = matches[selected] ?? null
  useLayoutEffect(() => onMatch(active), [active, onMatch])
  useLayoutEffect(() => {
    box.current?.focus()
    box.current?.select()
  }, [props.focusRequest])

  const step = (direction: number) => {
    if (matches.length) setIndex((selected + direction + matches.length) % matches.length)
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const chat = box.current?.closest('.chat')
      if (!chat?.contains(event.target as Node) || event.isComposing || event.keyCode === 229 || event.altKey) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') {
        event.preventDefault()
        event.stopPropagation()
        step(event.shiftKey ? -1 : 1)
      } else if (!event.ctrlKey && !event.metaKey && event.shiftKey && event.key === 'F3') {
        event.preventDefault()
        event.stopPropagation()
        step(-1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [matches.length, selected])

  const count = !query.trim() ? '' : active ? `${selected + 1} / ${matches.length}` : t('No results')
  return (
    <div className="terminal-search" role="search" onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }}>
      <input
        ref={box}
        value={query}
        placeholder={t('Find')}
        aria-label={t('Find in chat')}
        spellCheck={false}
        onChange={(event) => {
          setQuery(event.currentTarget.value)
          setIndex(0)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }}
      />
      <span className="ts-count" aria-live="polite">{count}</span>
      <button className="mini" aria-label={t('Previous match')} disabled={!active} onClick={() => step(-1)}>↑</button>
      <button className="mini" aria-label={t('Next match')} disabled={!active} onClick={() => step(1)}>↓</button>
      <button className="mini" title={t('Close (Esc)')} aria-label={t('Close')} onClick={onClose}>×</button>
    </div>
  )
}
