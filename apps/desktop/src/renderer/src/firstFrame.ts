// Whether the window's page is drawn at all. Now and then a page is loaded, visible and working, and is
// never given a frame: its window stays empty (seen with Electron 45 on Windows).
// The page is the one that can tell, as its clock runs on; the app then sees to it (see main/notDrawn.ts).

/**
 * Seconds in a row a page that is seen goes without its first frame. Not proof by itself: on a computer
 * just started, the first frame of any window can take as long.
 */
export const SECONDS_WITHOUT_A_FRAME = 5
const SECOND = 1000
/** A second that took longer: the computer slept, or is too busy to say that no frame will come. */
const LATE = 1600

export interface PageClock {
  /** Calls back when the page is next drawn. */
  onFrame(callback: () => void): void
  /** Whether the page is seen: not in a window that is minimized, covered or put away, nor behind a locked screen. */
  seen(): boolean
  now(): number
  /** Calls back every so many ms; returns what ends it. */
  every(ms: number, callback: () => void): () => void
}

const browser: PageClock = {
  onFrame: (callback) => void requestAnimationFrame(callback),
  seen: () => document.visibilityState === 'visible',
  now: () => performance.now(),
  every: (ms, callback) => {
    const timer = setInterval(callback, ms)
    return () => clearInterval(timer)
  },
}

/**
 * Calls `tell(false)` when the page is not drawn though it is seen and the computer keeps up, again as long
 * as it is not, and `tell(true)` should it be drawn after that.
 */
export function watchFirstFrame(tell: (drawn: boolean) => void, page: PageClock = browser): void {
  let seconds = 0
  let told = false
  let last = page.now()
  const stop = page.every(SECOND, () => {
    const now = page.now()
    const late = now - last > LATE
    last = now
    seconds = late || !page.seen() ? 0 : seconds + 1
    if (seconds < SECONDS_WITHOUT_A_FRAME) return
    seconds = 0
    told = true
    tell(false)
  })
  page.onFrame(() => {
    stop()
    if (told) tell(true)
  })
}
