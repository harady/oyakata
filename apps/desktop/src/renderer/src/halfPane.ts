// How tall the message box may grow: half of the pane it is in (--half-pane in styles.css),
// or for a side chat's, half of the sidebar.
// Measured rather than written as a container's cqh: with each pane a size container, a typed key
// took longer to show and a growing conversation used more of the processor (see pnpm perf:compare).

import { useLayoutEffect, type RefObject } from 'react'

/** Keeps half the pane's height on the box, as the pane is resized or split. `shown`: the box is drawn. */
export function useHalfPane(ref: RefObject<HTMLElement | null>, shown = true): void {
  useLayoutEffect(() => {
    const box = ref.current
    const pane = box?.closest('.pane, .right-side')
    if (!box || !pane) return
    const fit = () => box.style.setProperty('--half-pane', `${pane.clientHeight / 2}px`)
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(pane)
    return () => watch.disconnect()
  }, [ref, shown])
}
