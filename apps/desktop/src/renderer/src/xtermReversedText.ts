// xterm 6.0.0 keeps the text of a terminal apart from what is behind it (`minimumContrastRatio`), but
// for reversed text in the terminal's own colors it compares the text's color with itself: the text,
// readable as it was, is drawn gray. Agents mark the chosen row of a list that way.
//
// Here, that text is left as it is. The method replaced is internal: this is tied to the version the
// app pins (see package.json), and does nothing if it is not there.

import type { Terminal } from '@xterm/xterm'

type Contrast = (element: HTMLElement, background: unknown, text: unknown, cell: { isInverse: () => number }, ...rest: unknown[]) => boolean
interface Inside {
  _core?: { _renderService?: { _renderer?: { value?: { _rowFactory?: { _applyMinimumContrast?: Contrast } } } } }
}

/** Applies the change above to a terminal once it is open. Says whether it could (see terminal-look.e2e). */
export function keepReversedText(term: Terminal): boolean {
  const rows = (term as unknown as Inside)._core?._renderService?._renderer?.value?._rowFactory
  const original = rows?._applyMinimumContrast
  if (!rows || typeof original !== 'function') return false
  rows._applyMinimumContrast = (element, background, text, cell, ...rest) =>
    background === text && !!cell.isInverse() ? false : original.call(rows, element, background, text, cell, ...rest)
  return true
}
