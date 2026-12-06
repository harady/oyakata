// Small helpers shared by the app's menus and popups.
import { useEffect, type RefObject } from 'react'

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

/**
 * Where a menu opened at a point goes so that it stays inside the window: moved back from the right
 * and bottom edges by `room` (its width and height, with a little space), and kept `margin` from the
 * left and top ones.
 */
export function placeInWindow(x: number, y: number, room: { width: number; height: number }, margin = 4): { left: number; top: number } {
  return {
    left: Math.max(margin, Math.min(x, window.innerWidth - room.width)),
    top: Math.max(margin, Math.min(y, window.innerHeight - room.height)),
  }
}
