// xterm 6.0.0 redraws every row of a terminal each time it scrolls, whether it is seen or not, and
// whether anything is selected or not: its selection service asks after every scroll (each line
// an agent prints once the screen is full) to draw the selection again, and its DOM renderer draws
// every row to do so. Its pause for a terminal not seen (in a tab behind, a workbench not shown)
// does not cover that path. With agents streaming in several terminals, that was most of the
// page's CPU.
//
// Here, a terminal's request to draw its selection is passed over when there was none and is none
// (nothing on screen changes), and, while the terminal is not seen, kept for when it is (as xterm
// keeps its other redraws). The method replaced is internal: this is tied to the version the app
// pins (see package.json), and does nothing if it is not there.

import type { Terminal } from '@xterm/xterm'

interface RenderServiceInside {
  handleSelectionChanged?: (start: [number, number] | undefined, end: [number, number] | undefined, columnSelectMode: boolean) => void
  _selectionState?: { start: [number, number] | undefined; end: [number, number] | undefined; columnSelectMode: boolean }
  _isPaused?: boolean
  _needsSelectionRefresh?: boolean
  _needsFullRefresh?: boolean
}

/**
 * Applies the change above to a terminal once it is open (its renderer is made by `open`). Says
 * whether it could: a check tells a version of xterm it no longer fits (see terminal-selection.e2e).
 */
export function quietSelectionRedraws(term: Terminal): boolean {
  const rs = (term as unknown as { _core?: { _renderService?: RenderServiceInside } })._core?._renderService
  const original = rs?.handleSelectionChanged
  const state = rs?._selectionState
  if (!rs || typeof original !== 'function' || !state || typeof rs._isPaused !== 'boolean') return false
  rs.handleSelectionChanged = (start, end, columnSelectMode) => {
    const none = !state.start && !state.end && !start && !end
    state.start = start
    state.end = end
    state.columnSelectMode = columnSelectMode
    if (none) return
    if (rs._isPaused) {
      // Drawn with the rest when it is seen again.
      rs._needsSelectionRefresh = true
      rs._needsFullRefresh = true
      return
    }
    original.call(rs, start, end, columnSelectMode)
  }
  return true
}
