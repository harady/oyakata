import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import type { ChatShown, ChatText } from '@oyakata/core'
import { t } from './i18n'

export interface ChatFindMatch {
  blockIndex: number
  itemId: string
  occurrence: number
  query: string
}

const patternOf = (query: string) => new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkRehype, { allowDangerousHtml: true })
const parsedReplies = new WeakMap<ChatText, string>()

interface MarkdownNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: MarkdownNode[]
}

function appendMarkdownText(node: MarkdownNode, parts: string[]): void {
  // Like the message renderer, keep literal HTML as text and hide URLs behind link labels.
  if (node.type === 'text' || node.type === 'raw') {
    parts.push(node.value ?? '')
    return
  }
  // Mermaid source is replaced with a diagram. The code block's header is UI, not message text.
  const classNames = node.properties?.className
  if (node.tagName === 'code' && Array.isArray(classNames) && classNames.includes('language-mermaid')) return
  for (const child of node.children ?? []) appendMarkdownText(child, parts)
}

function replyText(item: ChatText): string {
  const parsed = parsedReplies.get(item)
  if (parsed !== undefined) return parsed
  const parts: string[] = []
  appendMarkdownText(markdown.runSync(markdown.parse(item.text)), parts)
  const text = parts.join('')
  parsedReplies.set(item, text)
  return text
}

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
      const text = item.kind === 'text' ? replyText(item) : item.text
      for (const _ of text.matchAll(pattern)) results.push({ blockIndex, itemId: item.id, occurrence: occurrence++, query })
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
    if (!node.length || node.parentElement?.closest(
      'button:not(.file-link), .chat-sent-now-label, .chat-rewind, .file-link-problem, .code-lang, .diagram, .language-mermaid',
    )) continue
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
