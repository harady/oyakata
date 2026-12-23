// An item of a menu that opens a list beside it (the tab's and the session's right-click menus
// group their rarer entries this way). Pointing at it or clicking opens it; leaving it closes it.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { MenuItem, MenuList } from './agents'

/** The list's width, and the gap between it and the menu. */
const SIDE_ROOM = 230

export function MenuSub(props: { label: string; hint?: string; /** Stays open while its list has the keyboard, wherever the pointer is. */ stay?: boolean; /** Nothing to list, or not yet: the item keeps its place in the menu, and opens nothing. */ unavailable?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  // Opens to the left when there is no room on the right.
  const [flip, setFlip] = useState(false)
  // How far the list is moved up when it would run past the window's bottom.
  const [lift, setLift] = useState(0)
  const anchor = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const show = () => {
    if (anchor.current) setFlip(anchor.current.getBoundingClientRect().right + SIDE_ROOM > window.innerWidth)
    setOpen(true)
  }
  useLayoutEffect(() => {
    const el = list.current
    if (!open || !el) return
    // Measured as it is (with the lift it has now), so the list settles in one step; and again
    // whenever its size changes, as a list that fills in or is narrowed does.
    const place = () => {
      const { top, height } = el.getBoundingClientRect()
      setLift((now) => Math.max(0, now + top + height + 8 - window.innerHeight))
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    return () => watch.disconnect()
  }, [open, props.unavailable])
  return (
    <div className="submenu-anchor" ref={anchor} onMouseLeave={() => { if (props.stay && anchor.current?.contains(document.activeElement)) return; setOpen(false); setLift(0) }}>
      <MenuItem
        label={props.label}
        hint={props.hint}
        arrow
        expanded={open && !props.unavailable}
        unavailable={props.unavailable}
        // A click that follows the pointer resting on it must not shut it; the key (no pointer) toggles.
        onPick={(e?: unknown) => (e && typeof e === 'object' && 'detail' in e && e.detail === 0 && open ? setOpen(false) : show())}
        onHover={show}
      />
      {open && !props.unavailable && (
        <div ref={list} className={`options-menu submenu side ${flip ? 'flip' : ''}`} role="menu" aria-label={props.label} style={lift ? { top: -4 - lift } : undefined}>
          <MenuList>{props.children}</MenuList>
        </div>
      )}
    </div>
  )
}
