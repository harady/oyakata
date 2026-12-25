// How wide each row of the sidebar's lists is, told to its styles: what the row leaves out goes by it
// (see .s-line in sidebar.css). Written only when a width changes. A CSS container in each row would
// say the same, but the styles of all their contents are then worked out again whenever the page is
// given a new style sheet, as it is several times by each terminal that opens.

/** The widths at which a row leaves more out. */
const NARROW = [280, 170, 140, 110]

const rows = new ResizeObserver((entries) => {
  for (const { target, contentRect: { width } } of entries) {
    // Not shown now: it is told once it is.
    if (!width) continue
    const row = target as HTMLElement
    row.style.setProperty('--row', `${width}px`)
    row.dataset.narrow = NARROW.filter((most) => width <= most).join(' ')
  }
})

/** For the `ref` of a row's .s-line, and of a workbench's row. */
export function rowWidth(row: HTMLElement | null): (() => void) | undefined {
  if (!row) return undefined
  rows.observe(row)
  return () => rows.unobserve(row)
}
