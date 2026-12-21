// Where a key moves the focus between the cells of a table preview, as in spreadsheets: the arrow
// keys to the next cell that way, Tab and Shift+Tab along the row and on to the next or previous
// row. Rows may be of different lengths.

/** A cell by its place among the rows shown (sorted, if they are) and its column. */
export interface CellAt { index: number; column: number }

/**
 * The cell a key moves to; 'leave' for Tab past the last cell or Shift+Tab before the first, so
 * the focus goes on out of the table; null for a key that does not move.
 */
export function cellAfterKey(lengthOf: (index: number) => number, count: number, at: CellAt, key: string, shift: boolean): CellAt | 'leave' | null {
  const last = (index: number) => Math.max(0, lengthOf(index) - 1)
  const keep = (index: number, column: number): CellAt => ({ index, column: Math.min(column, last(index)) })
  if (key === 'Tab') {
    if (!shift) {
      if (at.column < last(at.index)) return { index: at.index, column: at.column + 1 }
      return at.index + 1 < count ? { index: at.index + 1, column: 0 } : 'leave'
    }
    if (at.column > 0) return { index: at.index, column: at.column - 1 }
    return at.index > 0 ? { index: at.index - 1, column: last(at.index - 1) } : 'leave'
  }
  if (shift) return null
  if (key === 'ArrowUp') return keep(Math.max(0, at.index - 1), at.column)
  if (key === 'ArrowDown') return keep(Math.min(count - 1, at.index + 1), at.column)
  if (key === 'ArrowLeft') return { index: at.index, column: Math.max(0, at.column - 1) }
  if (key === 'ArrowRight') return { index: at.index, column: Math.min(last(at.index), at.column + 1) }
  return null
}
