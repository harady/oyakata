import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatShown, ChatText } from '@oyakata/core'
import type { ChatFound, HistoryFind } from '../../shared/api'
import { countMatches, findPattern, replyText, userText, type ChatFindHit, type PictureLines } from '../../shared/chatFindText'
import { usePictureLines } from './sentPictures'
import { t } from './i18n'

export interface ChatFindMatch {
  /** The block it is in; -1 for one in a part of the conversation the chat has not read. */
  blockIndex: number
  itemId: string
  occurrence: number
  query: string
  /** In a part not read: where its line starts in the conversation's file (see ChatFindOutside). */
  at?: number
  /** Which asking this is (words typed, a step to another match): the chat goes to a match once for each. */
  ask?: number
}

/**
 * The parts of a long conversation the chat has not read (it has its file from `before` to `after`;
 * null: to its end), and how to look in them (the chat worker does, see chatSearch.ts).
 */
export interface ChatFindOutside {
  before: number
  after: number | null
  find: (query: string, ranges: [number, number | null][]) => Promise<ChatFound | null>
}

/** How long the query stays as typed before the parts not read are looked in. */
const FIND_WAIT_MS = 250

const shownReplies = new WeakMap<ChatText, string>()

function replyTextOf(item: ChatText): string {
  const shown = shownReplies.get(item)
  if (shown !== undefined) return shown
  const text = replyText(item.text)
  shownReplies.set(item, text)
  return text
}

/** Search the conversation model, including messages in folded turns and outside the visible window. */
function matchesOf(blocks: readonly ChatShown[], query: string, pictures: PictureLines): ChatFindMatch[] {
  if (!query.trim()) return []
  const pattern = findPattern(query)
  const results: ChatFindMatch[] = []
  blocks.forEach((block, blockIndex) => {
    const messages = block.kind === 'turn-steps' ? block.blocks : [block]
    for (const item of messages) {
      if (item.kind !== 'user' && item.kind !== 'text') continue
      const count = countMatches(item.kind === 'text' ? replyTextOf(item) : userText(item, pictures), pattern)
      for (let occurrence = 0; occurrence < count; occurrence++) results.push({ blockIndex, itemId: item.id, occurrence, query })
    }
  })
  return results
}

type FileRange = [number, number | null]

/** The parts of `need` that `known` does not cover (null: the end of the file). */
function notCovered(need: readonly FileRange[], known: readonly FileRange[]): FileRange[] {
  const end = (e: number | null) => e ?? Infinity
  let left = need.map(([s, e]): [number, number] => [s, end(e)])
  for (const [ks, ke] of known) {
    left = left.flatMap(([s, e]): [number, number][] =>
      end(ke) <= s || ks >= e ? [[s, e]] : [...(ks > s ? [[s, ks] as [number, number]] : []), ...(end(ke) < e ? [[end(ke), e] as [number, number]] : [])],
    )
  }
  return left.filter(([s, e]) => e > s).map(([s, e]) => [s, e === Infinity ? null : e])
}

const keyOf = (m: ChatFindMatch) => `${m.itemId}\n${m.occurrence}`

/** Counts the askings of every find, so that no two chats or openings take one another's. */
let asks = 0

/** The selected occurrence in the rendered message, which can span Markdown elements. */
export function rangeOfChatMatch(root: HTMLElement, match: ChatFindMatch): Range | null {
  return rangesIn(root, match.query)[match.occurrence] ?? null
}

/** The messages and replies drawn in `root`, itself one or not: what find looks in. */
const MESSAGES = '.md[data-quotable], .chat-user, .chat-mail-row'

/** Every occurrence in the messages drawn in `root`, in the order they are read. */
export function rangesOfQuery(root: HTMLElement, query: string): Range[] {
  const found = root.matches(MESSAGES) ? [root] : Array.from(root.querySelectorAll<HTMLElement>(MESSAGES))
  // A reply inside a message is looked in once.
  return found.filter((el) => !el.parentElement?.closest(MESSAGES)).flatMap((el) => rangesIn(el, query))
}

function rangesIn(root: HTMLElement, query: string): Range[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const parts: { node: Text; offset: number }[] = []
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.length || node.parentElement?.closest(
      'button:not(.file-link), .chat-sent-now-label, .chat-sent-at, .chat-rewind, .chat-edit, .file-link-problem, .code-lang, .diagram, .language-mermaid',
    )) continue
    parts.push({ node, offset: text.length })
    text += node.data
  }
  const ranges: Range[] = []
  // The hits come in order, as the parts do: each is looked for from where the last one was.
  let at = 0
  for (const hit of text.matchAll(findPattern(query))) {
    const start = hit.index
    const end = start + hit[0].length
    while (at < parts.length && parts[at]!.offset + parts[at]!.node.length <= start) at++
    let to = at
    while (to < parts.length && parts[to]!.offset + parts[to]!.node.length < end) to++
    const first = parts[at]
    const last = parts[to]
    if (!first || !last) break
    const range = new Range()
    range.setStart(first.node, start - first.offset)
    range.setEnd(last.node, end - last.offset)
    ranges.push(range)
  }
  return ranges
}

export function ChatFind(props: {
  blocks: readonly ChatShown[]
  focusRequest: number
  initial?: HistoryFind
  onMatch: (match: ChatFindMatch | null) => void
  onClose: () => void
  /** The parts of a long conversation not read, looked in too. */
  outside?: ChatFindOutside
  /** Which of the matches to start at, by what is on the screen. */
  startAt: (matches: readonly ChatFindMatch[]) => number
}) {
  const { onMatch, onClose, outside } = props
  const [query, setQuery] = useState(props.initial?.query ?? '')
  // The match chosen, kept as matches come and go (those of the parts not read come later).
  const [chosen, setChosen] = useState<{ key: string | null; index: number }>(() => {
    // Do not choose a different occurrence while waiting for the exact message from History.
    // With a stale location leave the latest in view until the person steps through the hits.
    if (props.initial) return { key: props.initial.itemId ? props.initial.itemId + '\n0' : '', index: -1 }
    return { key: null, index: 0 }
  })
  // What was found in the parts not read, for the query, and which parts were looked in.
  const [found, setFound] = useState<{ query: string; looked: FileRange[]; hits: ChatFindHit[] }>({ query: '', looked: [], hits: [] })
  const [looking, setLooking] = useState(false)
  const [ask, setAsk] = useState(() => ++asks)
  const box = useRef<HTMLInputElement>(null)

  const before = outside?.before ?? 0
  const after = outside?.after ?? null
  const find = outside?.find
  useEffect(() => {
    const need: FileRange[] = [...(before > 0 ? [[0, before] as FileRange] : []), ...(after !== null ? [[after, null] as FileRange] : [])]
    const parts = find && query.trim() ? notCovered(need, found.query === query ? found.looked : []) : []
    if (!find || !parts.length) {
      setLooking(false)
      return
    }
    setLooking(true)
    let live = true
    // Typed: looked for once the typing stops. The same words where the chat went (the part read
    // moved): at once, as what was read before is now among the parts not read.
    const wait = found.query === query ? 0 : FIND_WAIT_MS
    const timer = setTimeout(() => {
      void find(query, parts)
        .catch(() => null)
        .then((result) => {
          if (!live) return
          setLooking(false)
          // Not looked in (gone, or a newer search took its place): not asked for again until something changes.
          setFound((was) => {
            const base = was.query === query ? was : { query, looked: [], hits: [] }
            // By message, as the worker gives them: one revised in a later part keeps where it was, with its new count.
            const byId = new Map(base.hits.map((h) => [h.id, h]))
            for (const h of result?.hits ?? []) byId.set(h.id, byId.has(h.id) ? { ...byId.get(h.id)!, count: h.count } : h)
            const hits = [...byId.values()].sort((a, b) => a.at - b.at)
            return { query, looked: [...base.looked, ...parts], hits }
          })
        })
    }, wait)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [find, query, before, after, found])

  const pictures = usePictureLines()
  const matches = useMemo(() => {
    const read = matchesOf(props.blocks, query, pictures)
    if (!outside || found.query !== query || !found.hits.length) return read
    // Those in the parts not read, before and after the part read; those read are among the blocks.
    const earlier: ChatFindMatch[] = []
    const later: ChatFindMatch[] = []
    for (const hit of found.hits) {
      const list = hit.at < before ? earlier : after !== null && hit.at >= after ? later : null
      for (let occurrence = 0; list && occurrence < hit.count; occurrence++) list.push({ blockIndex: -1, itemId: hit.id, occurrence, query, at: hit.at })
    }
    return [...earlier, ...read, ...later]
  }, [props.blocks, query, pictures, outside, found, before, after])

  // The match chosen; at first the one on the screen (see startAt), which is read once it is laid
  // out. Kept from then on: the chat does not go elsewhere as the parts not read are looked in.
  let selected = chosen.key === null ? -1 : matches.findIndex((m) => keyOf(m) === chosen.key)
  if (selected < 0 && chosen.key !== null) selected = Math.min(chosen.index, matches.length - 1)
  const picked = matches[selected] ?? null
  const { startAt } = props
  useLayoutEffect(() => {
    if (chosen.key !== null || !matches.length) return
    const index = startAt(matches)
    setChosen({ key: keyOf(matches[index]!), index })
  }, [matches, chosen.key, startAt])
  // The same match, while it stays where it is and nothing new is asked.
  const active = useMemo(() => picked && { ...picked, ask }, [picked?.itemId, picked?.occurrence, picked?.blockIndex, picked?.at, picked?.query, ask])
  useLayoutEffect(() => onMatch(active), [active, onMatch])
  useLayoutEffect(() => {
    box.current?.focus()
    box.current?.select()
  }, [props.focusRequest])

  const step = (direction: number) => {
    if (!matches.length) return
    const index = selected < 0 ? (direction === 1 ? 0 : matches.length - 1) : (selected + direction + matches.length) % matches.length
    setChosen({ key: keyOf(matches[index]!), index })
    setAsk(++asks)
  }
  const stepNow = useRef(step)
  stepNow.current = step
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const chat = box.current?.closest('.chat')
      if (!chat?.contains(event.target as Node) || event.isComposing || event.keyCode === 229 || event.altKey) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') {
        event.preventDefault()
        event.stopPropagation()
        stepNow.current(event.shiftKey ? -1 : 1)
      } else if (!event.ctrlKey && !event.metaKey && event.shiftKey && event.key === 'F3') {
        event.preventDefault()
        event.stopPropagation()
        stepNow.current(-1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // "…" while the parts not read are still being looked in.
  const more = looking ? '…' : ''
  const count = !query.trim() ? '' : active ? `${selected + 1} / ${matches.length}${more}` : matches.length ? `– / ${matches.length}${more}` : more || t('No results')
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
          setChosen({ key: null, index: 0 })
          setAsk(++asks)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }}
      />
      {/* Together, so that a narrow pane moves all of them under the box. */}
      <span className="chat-find-tools">
        <span className="ts-count" aria-live="polite">{count}</span>
        <span className="chat-find-buttons">
          <button className="mini" aria-label={t('Previous match')} title={t('Previous match')} disabled={!matches.length} onClick={() => step(-1)}>↑</button>
          <button className="mini" aria-label={t('Next match')} title={t('Next match')} disabled={!matches.length} onClick={() => step(1)}>↓</button>
          <button className="mini" title={t('Close (Esc)')} aria-label={t('Close')} onClick={onClose}>×</button>
        </span>
      </span>
    </div>
  )
}
