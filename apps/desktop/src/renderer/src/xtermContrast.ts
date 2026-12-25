// What xterm 6.0.0 gets wrong as it keeps the text of a terminal apart from what is behind it
// (`minimumContrastRatio`), put right here:
//
// - Reversed text in the terminal's own colors: it compares the text's color with itself, so the text,
//   readable as it was, is drawn gray. Agents mark the chosen row of a list that way. It is left as it is.
// - Boxes and blocks, which are pictures and keep their colors: neighbors of one color are drawn as one
//   piece, and its first character decides for all. Blocks after a space were darkened (stripes in the
//   picture an agent greets with), and text after a line of a box was left as pale as it was. A piece now
//   ends where the one meets the other: a width that differs by next to nothing is enough for that.
//
// The parts replaced are internal: this is tied to the version the app pins (see package.json), and does
// nothing if they are not there.

import type { Terminal } from '@xterm/xterm'

type Contrast = (element: HTMLElement, background: unknown, text: unknown, cell: { isInverse: () => number }, ...rest: unknown[]) => boolean
type Width = (chars: string, ...rest: unknown[]) => number
interface Renderer { _rowFactory?: { _applyMinimumContrast?: Contrast }; _widthCache?: { get?: Width } }
interface Inside { _core?: { _renderService?: { _renderer?: { value?: Renderer } } } }

/** In pixels: far less than can be seen, but not the same number. */
const APART = 1e-4

/** The characters xterm keeps the color of: lines, blocks, and the Powerline symbols. */
const isPicture = (code: number): boolean => (code >= 0x2500 && code <= 0x259f) || (code >= 0xe0a4 && code <= 0xe0d6)

/** Applies the changes above to a terminal once it is open. Says whether it could (see terminal-look.e2e). */
export function fitContrast(term: Terminal): boolean {
  const renderer = (term as unknown as Inside)._core?._renderService?._renderer?.value
  const rows = renderer?._rowFactory
  const widths = renderer?._widthCache
  const contrast = rows?._applyMinimumContrast
  const width = widths?.get
  if (!rows || !widths || typeof contrast !== 'function' || typeof width !== 'function') return false
  rows._applyMinimumContrast = (element, background, text, cell, ...rest) =>
    background === text && !!cell.isInverse() ? false : contrast.call(rows, element, background, text, cell, ...rest)
  widths.get = (chars, ...rest) => {
    const measured = width.call(widths, chars, ...rest)
    return isPicture(chars.charCodeAt(0)) ? measured + APART : measured
  }
  return true
}
