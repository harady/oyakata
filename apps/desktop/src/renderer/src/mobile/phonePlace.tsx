// Where one was in a list of the phone's page, to be there again on coming back to it. Kept by the
// rows on the screen, not by how far it was scrolled: rows may have come or gone meanwhile. A row is
// one with `data-place`, which says which it is.

import { useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react'

export interface Place {
  /** How far it was scrolled: for when none of the rows is there any more. */
  at: number
  /** The rows on the screen, from the top, each with its height there. */
  rows: readonly { key: string; top: number }[]
}

// Going back, the browser would scroll to where the page was by its own count, after the list is
// put back by its rows.
history.scrollRestoration = 'manual'

/** What scrolls `el`: itself or the nearest around it that has more than it shows; else the page. */
function scrollerOf(el: Element): Element {
  for (let now: Element | null = el; now && now !== document.body; now = now.parentElement) {
    if (now.scrollHeight > now.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(now).overflowY)) return now
  }
  return document.scrollingElement ?? document.documentElement
}

/** Where `list` is now; null at its top, where new rows above are to be seen. */
export function placeOf(list: Element): Place | null {
  const scroller = scrollerOf(list)
  if (!scroller.scrollTop) return null
  // Under a head that stays at the top, a row is not on the screen.
  const head = list.querySelector('.phone-head')?.getBoundingClientRect().bottom
  const edge = Math.max(head ?? 0, list.getBoundingClientRect().top, 0)
  const rows = [...list.querySelectorAll<HTMLElement>('[data-place]')]
    .map((row) => ({ key: row.dataset.place!, box: row.getBoundingClientRect() }))
    .filter(({ box }) => box.bottom > edge && box.top < window.innerHeight)
    .map(({ key, box }) => ({ key, top: box.top }))
  return { at: scroller.scrollTop, rows }
}

/** Puts `list` back at `place`: the first of its rows still there, at the height it was. */
export function goTo(list: Element, place: Place): void {
  const here = new Map([...list.querySelectorAll<HTMLElement>('[data-place]')].map((row) => [row.dataset.place, row]))
  const was = place.rows.find((row) => here.has(row.key))
  const row = was && here.get(was.key)!
  const scroller = scrollerOf(list)
  scroller.scrollTop = row ? scroller.scrollTop + row.getBoundingClientRect().top - was.top : place.at
}

/** A list that takes the place of others on the page, and is where it was when it comes back. */
export function KeptPlace(props: { place: MutableRefObject<Place | null>; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = ref.current!
    if (props.place.current) goTo(list, props.place.current)
    // The page may still be scrolled by what was over the list.
    else window.scrollTo(0, 0)
    // Still on the page as it is left.
    return () => {
      props.place.current = placeOf(list)
    }
  }, [props.place])
  return (
    <div className={props.className} ref={ref}>
      {props.children}
    </div>
  )
}
