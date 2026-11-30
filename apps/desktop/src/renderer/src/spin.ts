// The working marks move from two clocks shared by all of them. A mark moved smoothly by the
// browser makes it draw the window again on every frame for as long as any agent works, which is
// heavy; these change a few small marks a few times a second instead.
// - The marks of the sidebar and the tabs turn a quarter at a time, twice a second.
// - The mark of a chat's working row twinkles: a star that grows and shrinks, a shape every
//   0.24 s. Only the marks on screen are changed, and the clock runs only while one is.
// Neither clock runs while the window is hidden, nor at all when the system asks for less motion.
// Each mark is changed by itself, so nothing else on the page is styled again.
// (A CSS animation in steps was measured too: while one runs, the browser keeps ticking on every
// frame: it cost as much as this clock at 0.12 s a shape, and more at every slower pace.)

const TURN_EVERY_MS = 500
const TURNING = '.st-working .st-icon, .st-background .st-icon, .tab-status.ts-working, .tab-status.ts-background'
const TWINKLE_EVERY_MS = 240
const TWINKLING = '.chat-working-mark'
const STAR = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
/** The chat mark when it does not move: the star at its fullest. */
export const STILL = '✳'

let turnTimer: ReturnType<typeof setInterval> | null = null
let quarter = 0
let twinkleTimer: ReturnType<typeof setInterval> | null = null
let frame = 0
/** The chat marks on screen, as their rows' observer last said. */
const onScreen = new Set<HTMLElement>()
const watched = new WeakSet<HTMLElement>()
let seen: IntersectionObserver | null = null

const lessMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Changes the words of the mark's text, not the text itself: a new child would be a change of
 * the page's elements, which the page's observer below would answer by looking the page over.
 */
function show(mark: HTMLElement, shape: string): void {
  const text = mark.firstChild
  if (text instanceof Text) text.data = shape
}

function turn(): void {
  const marks = document.hidden ? [] : document.querySelectorAll<HTMLElement>(TURNING)
  if (!marks.length) return stopTurning()
  quarter = (quarter + 1) % 4
  for (const mark of marks) mark.style.transform = `rotate(${quarter * 90}deg)`
}

function twinkle(): void {
  for (const mark of onScreen) if (!mark.isConnected) onScreen.delete(mark)
  if (document.hidden || !onScreen.size) return stopTwinkling()
  frame = (frame + 1) % STAR.length
  for (const mark of onScreen) show(mark, STAR[frame]!)
}

function stopTurning(): void {
  if (turnTimer) clearInterval(turnTimer)
  turnTimer = null
}

function stopTwinkling(): void {
  if (twinkleTimer) clearInterval(twinkleTimer)
  twinkleTimer = null
}

/** Starts the clocks a shown mark needs, while the window can be seen. */
function check(): void {
  if (document.hidden || lessMotion()) return
  if (!turnTimer && document.querySelector(TURNING)) turnTimer = setInterval(turn, TURN_EVERY_MS)
  // New chat marks are watched for coming on screen; the observer starts their clock.
  for (const mark of document.querySelectorAll<HTMLElement>(TWINKLING)) {
    if (watched.has(mark)) continue
    watched.add(mark)
    seen!.observe(mark)
  }
  if (!twinkleTimer && onScreen.size) twinkleTimer = setInterval(twinkle, TWINKLE_EVERY_MS)
}

export function startSpinning(): void {
  seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const mark = e.target as HTMLElement
      if (e.isIntersecting && mark.isConnected) onScreen.add(mark)
      else {
        onScreen.delete(mark)
        if (!mark.isConnected) {
          seen!.unobserve(mark)
          watched.delete(mark)
        }
      }
    }
    check()
  })
  // Marks come and go with the statuses: looked for when the page changes, at most every 0.1 s.
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    setTimeout(() => {
      queued = false
      check()
    }, 100)
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  document.addEventListener('visibilitychange', check)
  // Less motion asked for meanwhile: the marks stop where they are upright and whole.
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    if (!e.matches) return check()
    stopTurning()
    stopTwinkling()
    for (const mark of document.querySelectorAll<HTMLElement>(TURNING)) mark.style.transform = ''
    for (const mark of document.querySelectorAll<HTMLElement>(TWINKLING)) show(mark, STILL)
  })
  check()
}
