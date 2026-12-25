// Small helpers shared by the app's menus and popups.
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Closes a menu on Esc (taken first: it must not reach a terminal, where it would stop the agent) or
 * a click outside it. `onClose` is told which closed it; after Esc, the keyboard goes back to
 * `keyboardFrom` when one is given.
 */
export function useMenuDismiss(ref: RefObject<HTMLElement | null>, onClose: (by: 'key' | 'click') => void, keyboardFrom?: HTMLElement): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onClose('key')
      keyboardFrom?.focus()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose('click')
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [ref, onClose, keyboardFrom])
}

/** The keys that open a row's menu: a Mac has no other way to than these, so each row answers them itself. */
export const isMenuKey = (e: { key: string; shiftKey: boolean }): boolean => (e.key === 'F10' && e.shiftKey) || (e.key === 'ContextMenu' && !e.shiftKey)

/**
 * Where a menu opened at a point goes so that it stays inside the window: moved back from the right
 * and bottom edges by `room` (its width and height, with a little space), and kept `margin` from the
 * left and top ones.
 */
function placeInWindow(x: number, y: number, room: { width: number; height: number }, margin = 4): { left: number; top: number } {
  return {
    left: Math.max(margin, Math.min(x, window.innerWidth - room.width)),
    top: Math.max(margin, Math.min(y, window.innerHeight - room.height)),
  }
}

/**
 * Where a menu opened at (x, y) shows, kept whole inside the window by its size as drawn, `margin`
 * from the edges: measured before it shows, and again whenever its size changes (items it reads
 * later, such as the editors to open a file with, make it taller).
 */
export function useInWindow(ref: RefObject<HTMLElement | null>, x: number, y: number, margin = 4): { left: number; top: number } {
  const [at, setAt] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const place = () => {
      const box = menu.getBoundingClientRect()
      const next = placeInWindow(x, y, { width: box.width + margin, height: box.height + margin }, margin)
      setAt((now) => (now.left === next.left && now.top === next.top ? now : next))
    }
    place()
    const resized = new ResizeObserver(place)
    resized.observe(menu)
    return () => resized.disconnect()
  }, [ref, x, y, margin])
  return at
}
