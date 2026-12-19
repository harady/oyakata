// Where in a conversation its scrollbar's thumb is, while the thumb is held. The list's height was
// estimated for what it has not drawn, so a place in it is told in pieces (a turn not read, a row,
// the end of the list) and how far into one, not in pixels: the piece is then shown there however
// tall it turns out. Taken as the thumb is, and kept until it is let go: rows drawn on the way,
// taller or shorter than estimated, neither move the thumb nor add up to another place under it.

export interface Place {
  piece: number
  /** How far into the piece: 0 at its start, 1 at its end. */
  part: number
  /** Pixels before the first piece (negative) or past the last. */
  beyond: number
}

/** The last of `tops` at or above `y` (the last one is the end of them all, not a piece). */
function pieceAt(tops: Float64Array, y: number): number {
  let lo = 0
  let hi = tops.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (tops[mid]! <= y) lo = mid
    else hi = mid - 1
  }
  return Math.max(0, lo)
}

export class HeldPlaces {
  /** Where each piece starts in the list, as the thumb was taken: one more than the pieces, the last the list's end. */
  readonly tops: Float64Array
  /** Where the list was scrolled to then, and what was at the thumb's line (see lineAt), as a height in `tops`. */
  readonly takenAt: number
  private readonly shown: number

  constructor(tops: Float64Array, takenAt: number, shown: number) {
    this.tops = tops
    this.takenAt = takenAt
    this.shown = Math.max(0, Math.min(tops[tops.length - 1]!, shown))
  }

  get pieces(): number {
    return this.tops.length - 1
  }

  /** How tall a piece was taken to be. */
  height(piece: number): number {
    return this.tops[piece + 1]! - this.tops[piece]!
  }

  /**
   * The place with the list scrolled to `top` of `most`: its start at 0, its end at `most`, what was
   * shown as the thumb was taken where it was taken, and evenly between, so nothing jumps as the
   * thumb starts to move, and both ends are where the thumb has nowhere further to go.
   */
  at(top: number, most: number): Place {
    const end = this.tops[this.pieces]!
    const y =
      most <= 0 || top >= most ? end
      : top <= 0 ? 0
      : top <= this.takenAt ? (this.shown * top) / this.takenAt
      : this.shown + ((end - this.shown) * (top - this.takenAt)) / Math.max(1, most - this.takenAt)
    return this.placeOf(y)
  }

  /** The place `y` pixels down the list as it was taken to be. */
  placeOf(y: number): Place {
    const piece = pieceAt(this.tops, y)
    const into = y - this.tops[piece]!
    const height = this.height(piece)
    if (into < 0) return { piece, part: 0, beyond: into }
    return { piece, part: height > 0 ? Math.min(1, into / height) : 0, beyond: Math.max(0, into - height) }
  }
}

/**
 * How far down the view the thumb's place is shown: at its top with the list at its start, at its
 * bottom at its end, as the thumb itself goes down its track. So the whole of the first and the
 * last pieces can be reached.
 */
export function lineAt(top: number, most: number, view: number): number {
  return most <= 0 ? view : Math.max(0, Math.min(1, top / most)) * view
}
