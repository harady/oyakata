import { useLayoutEffect, type RefObject } from 'react'
import { keepRecent } from './keptRecent'

/** How far down each place was being read, kept while the app runs. */
const tops = new Map<string, number>()
const MOST = 100
/** What is shown again may fill in a moment, a part at a time: the place is held for this long. */
const WAIT_MS = 5000
const STEP_MS = 30

/**
 * Keeps where `box` is scrolled to under `key`, and goes back there when it shows that again. What
 * fills in a moment later is waited for, until the person moves in it themselves.
 */
export function useKeptScroll(box: RefObject<HTMLElement | null>, key: string | null): void {
  useLayoutEffect(() => {
    const el = box.current
    if (!el || key === null) return
    const target = tops.get(key) ?? 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const until = Date.now() + WAIT_MS
    let going = target > 0
    // Where it was last put here: moved since by something else (a row brought into view), it is left alone.
    let put: number | undefined
    const stop = () => {
      going = false
      clearTimeout(timer)
      el.style.overflowAnchor = ''
    }
    const save = () => { if (!going) keepRecent(tops, key, el.scrollTop, MOST) }
    const go = () => {
      // Moved from elsewhere: where it is now is the place from here on.
      if (put !== undefined && Math.abs(el.scrollTop - put) > 1) {
        stop()
        return save()
      }
      el.scrollTop = target
      put = el.scrollTop
      if (Date.now() > until) stop()
      else timer = setTimeout(go, STEP_MS)
    }
    if (going) {
      // What fills in above must not carry the view along: it is put back where it was until all is in.
      el.style.overflowAnchor = 'none'
      go()
    } else el.scrollTop = 0
    const moves = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
    el.addEventListener('scroll', save, { passive: true })
    for (const move of moves) el.addEventListener(move, stop, { passive: true })
    return () => {
      stop()
      el.removeEventListener('scroll', save)
      for (const move of moves) el.removeEventListener(move, stop)
    }
  }, [box, key])
}
