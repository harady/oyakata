// Words of a reply still being written come in from faint to full ink. Only the colour of the new
// characters changes (CSS highlights): the message's elements are left as they are, so nothing is
// laid out again, and nothing runs once the last words are fully drawn.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** How many steps the ink takes, and how long each lasts (a quarter of a second in all). */
export const FADE_STEPS = 5
export const FADE_STEP_MS = 50
/** More than this already written when the reply is first drawn (a chat opened in mid-reply) is not faded. */
const ALREADY_THERE = 200

/** Characters (by their place in the drawn text) that came in together. */
export interface FadeChunk { from: number; to: number; born: number }

/**
 * The chunks still coming in after the drawn text changed from `before` to `after`: what follows
 * the part the two share is new. Markdown can redraw the end (a `**` that turns into bold), so
 * older chunks are cut back to what stayed.
 */
export function fadeChunks(chunks: readonly FadeChunk[], before: string, after: string, now: number): FadeChunk[] {
  let same = 0
  const most = Math.min(before.length, after.length)
  while (same < most && before[same] === after[same]) same++
  const kept = chunks
    .filter((c) => c.from < same && now - c.born < FADE_STEPS * FADE_STEP_MS)
    .map((c) => (c.to > same ? { ...c, to: same } : c))
  if (after.length > same) kept.push({ from: same, to: after.length, born: now })
  return kept
}

/** Which step a chunk is at (0 is the faintest), or null once it is fully drawn. */
export function fadeStep(born: number, now: number): number | null {
  const step = Math.floor((now - born) / FADE_STEP_MS)
  return step < FADE_STEPS ? Math.max(0, step) : null
}

let steps: Highlight[] | null = null

/** One highlight for each step, shared by every reply being written in this window (styles.css). */
function stepHighlights(): Highlight[] {
  steps ??= Array.from({ length: FADE_STEPS }, (_, i) => {
    const highlight = new Highlight()
    CSS.highlights.set(`reply-fade-${i}`, highlight)
    return highlight
  })
  return steps
}

/** The range over the characters from `from` to `to` of an element's text. */
function textRange(element: Element, from: number, to: number): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let at = 0
  let started = false
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.nodeValue?.length ?? 0
    if (!started && from < at + length) {
      range.setStart(node, from - at)
      started = true
    }
    if (started && to <= at + length) {
      range.setEnd(node, to - at)
      return range
    }
    at += length
  }
  return null
}

/** Fades in what is added to the element's text each time `text` changes. */
export function useFadeIn(element: RefObject<Element | null>, text: string): void {
  const drawn = useRef<string | null>(null)
  const chunks = useRef<FadeChunk[]>([])
  const painted = useRef<[Highlight, Range][]>([])
  const timer = useRef<number | undefined>(undefined)

  const clear = () => {
    for (const [highlight, range] of painted.current) highlight.delete(range)
    painted.current = []
    window.clearTimeout(timer.current)
  }
  // Puts each chunk's characters in the highlight of its step, and comes back for the next step.
  const paint = () => {
    clear()
    const el = element.current
    if (!el) return
    const now = performance.now()
    chunks.current = chunks.current.filter((chunk) => {
      const step = fadeStep(chunk.born, now)
      if (step === null) return false
      const range = textRange(el, chunk.from, chunk.to)
      if (range) {
        const highlight = stepHighlights()[step]!
        highlight.add(range)
        painted.current.push([highlight, range])
      }
      return true
    })
    if (chunks.current.length) timer.current = window.setTimeout(paint, FADE_STEP_MS)
  }

  // Before the new words are painted, so they never flash in full ink first.
  useLayoutEffect(() => {
    const el = element.current
    if (!el || !globalThis.CSS?.highlights) return
    const after = el.textContent ?? ''
    const before = drawn.current ?? (after.length > ALREADY_THERE ? after : '')
    drawn.current = after
    // A window not on screen, or a person who asked for less motion: the words are simply there.
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) chunks.current = []
    else chunks.current = fadeChunks(chunks.current, before, after, performance.now())
    paint()
  }, [text])

  useEffect(() => clear, [])
}
