// The working marks turn a quarter at a time, twice a second, all from one clock: a mark
// turned smoothly by the browser makes it draw the window again on every frame for as long as any
// agent works, which is heavy; this turns a few small marks twice a second. The clock runs
// only while a working mark is shown and the window can be seen, and not at all when the system
// asks for less motion. Each mark is turned by itself, so nothing else on the page is styled again.

const EVERY_MS = 500
const MARKS = '.st-working .st-icon, .tab-status.ts-working, .chat-working-mark'

let timer: ReturnType<typeof setInterval> | null = null
let quarter = 0

function step(): void {
  const marks = document.hidden ? [] : document.querySelectorAll<HTMLElement>(MARKS)
  if (!marks.length) return stop()
  quarter = (quarter + 1) % 4
  // On the marks themselves: nothing else on the page is looked at again.
  for (const mark of marks) mark.style.transform = `rotate(${quarter * 90}deg)`
}

function stop(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** Starts the clock when a working mark is shown and the window can be seen. */
function check(): void {
  if (timer || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  if (document.querySelector(MARKS)) timer = setInterval(step, EVERY_MS)
}

export function startSpinning(): void {
  // Marks come and go with the statuses: looked for when the page changes, at most once a frame.
  let queued = false
  new MutationObserver(() => {
    if (queued || timer) return
    queued = true
    setTimeout(() => {
      queued = false
      check()
    }, 100)
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  document.addEventListener('visibilitychange', check)
  // Less motion asked for meanwhile: the marks stop where they are upright.
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    if (!e.matches) return check()
    stop()
    for (const mark of document.querySelectorAll<HTMLElement>(MARKS)) mark.style.transform = ''
  })
  check()
}
