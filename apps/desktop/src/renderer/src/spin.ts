import { useCallback } from 'react'

// Stepping a few small marks on one clock avoids making the browser draw each animation
// frame. Only mounted, visible marks take part. What moves while an agent works (these marks,
// and the seconds beside one) moves on the same beat: on a clock of its own, each has the window drawn
// for it alone, and the drawing costs far more than the step.
const BEAT_MS = 250
/** In beats: a mark turns a quarter twice a second, and a star takes its next shape on each. */
const TURN_BEATS = 2
const SECOND_BEATS = 4
const STAR = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
export const STILL = '✳'

type Mark = 'turn' | 'twinkle'
const marks = new Map<HTMLSpanElement, Mark>()
const turning = new Set<HTMLSpanElement>()
const twinkling = new Set<HTMLSpanElement>()
const visible = { turn: turning, twinkle: twinkling }
let seen: IntersectionObserver | null = null
let motion: MediaQueryList | null = null
/** What is told of each second, whether marks move or not. */
const seconds = new Set<() => void>()
let clock: ReturnType<typeof setInterval> | null = null
let beats = 0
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

function beat(): void {
  beats = (beats + 1) % SECOND_BEATS
  if (!motion?.matches) {
    twinkle()
    if (beats % TURN_BEATS === 0) turn()
  }
  if (beats === 0) for (const tick of seconds) tick()
}

function updateClock(): void {
  const moving = !motion?.matches && turning.size + twinkling.size > 0
  if (!document.hidden && (moving || seconds.size)) clock ??= setInterval(beat, BEAT_MS)
  else if (clock !== null) {
    clearInterval(clock)
    clock = null
  }
}

/** Calls `tick` each second while the window can be seen, as the marks move; stops with what it returns. */
export function everySecond(tick: () => void): () => void {
  seconds.add(tick)
  updateClock()
  return () => {
    seconds.delete(tick)
    updateClock()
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
      updateClock()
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
    updateClock()
  })
  document.addEventListener('visibilitychange', updateClock)
  motion.addEventListener('change', (event) => {
    if (event.matches) for (const [mark, kind] of marks) reset(mark, kind)
    updateClock()
  })
}
