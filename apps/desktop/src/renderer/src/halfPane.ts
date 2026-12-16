// How tall the message box may grow: half of the pane it is in (--half-pane in styles.css).
// Measured rather than written as a container's cqh: a pane that is a size container has its whole
// content styled during layout, which each typed key and each line of an answer then pays for.

import { useLayoutEffect, type RefObject } from 'react'

/** Keeps half the pane's height on the box, as the pane is resized or split. `shown`: the box is drawn. */
export function useHalfPane(ref: RefObject<HTMLElement | null>, shown = true): void {
  useLayoutEffect(() => {
    const box = ref.current
    const pane = box?.closest('.pane')
    if (!box || !pane) return
    const fit = () => box.style.setProperty('--half-pane', `${pane.clientHeight / 2}px`)
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(pane)
    return () => watch.disconnect()
  }, [ref, shown])
}
