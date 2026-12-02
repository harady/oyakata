import { useCallback } from 'react'

// Stepping a few small marks on shared clocks avoids making the browser draw each
// animation frame. Only mounted, visible marks take part.
const TURN_EVERY_MS = 500
const TWINKLE_EVERY_MS = 240
const STAR = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
export const STILL = '✳'

type Mark = 'turn' | 'twinkle'
const marks = new Map<HTMLSpanElement, Mark>()
const turning = new Set<HTMLSpanElement>()
const twinkling = new Set<HTMLSpanElement>()
const visible = { turn: turning, twinkle: twinkling }
let seen: IntersectionObserver | null = null
let motion: MediaQueryList | null = null
let turnTimer: ReturnType<typeof setInterval> | null = null
let twinkleTimer: ReturnType<typeof setInterval> | null = null
let quarter = 0
let frame = 0

function show(mark: HTMLSpanElement, shape: string): void {
  const text = mark.firstChild
  if (text instanceof Text && text.data !== shape) text.data = shape
}

function reset(mark: HTMLSpanElement, kind: Mark): void {
  if (kind === 'turn') {
    if (mark.style.transform) mark.style.transform = ''
  } else show(mark, STILL)
}

function turn(): void {
  quarter = (quarter + 1) % 4
  const rotation = `rotate(${quarter * 90}deg)`
  for (const mark of turning) mark.style.transform = rotation
}

function twinkle(): void {
  frame = (frame + 1) % STAR.length
  for (const mark of twinkling) show(mark, STAR[frame]!)
}

function updateClocks(): void {
  const animate = !document.hidden && !motion?.matches
  if (animate && turning.size) turnTimer ??= setInterval(turn, TURN_EVERY_MS)
  else if (turnTimer !== null) {
    clearInterval(turnTimer)
    turnTimer = null
  }
  if (animate && twinkling.size) twinkleTimer ??= setInterval(twinkle, TWINKLE_EVERY_MS)
  else if (twinkleTimer !== null) {
    clearInterval(twinkleTimer)
    twinkleTimer = null
  }
}

export function useWorkingMark(kind: Mark, active = true) {
  return useCallback((mark: HTMLSpanElement | null) => {
    if (!mark || !active || !seen) return
    marks.set(mark, kind)
    seen.observe(mark)
    return () => {
      seen?.unobserve(mark)
      marks.delete(mark)
      visible[kind].delete(mark)
      reset(mark, kind)
      updateClocks()
    }
  }, [kind, active])
}

export function startSpinning(): void {
  if (seen) return
  motion = matchMedia('(prefers-reduced-motion: reduce)')
  seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const mark = entry.target as HTMLSpanElement
      const kind = marks.get(mark)
      if (!kind) continue
      if (entry.isIntersecting) visible[kind].add(mark)
      else visible[kind].delete(mark)
    }
    updateClocks()
  })
  document.addEventListener('visibilitychange', updateClocks)
  motion.addEventListener('change', (event) => {
    if (event.matches) for (const [mark, kind] of marks) reset(mark, kind)
    updateClocks()
  })
}
