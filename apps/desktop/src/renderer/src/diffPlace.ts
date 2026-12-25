// Where a line of a diff has gone once the diff is read again: what the person was reading stays
// where it was on the screen as the file is written (chatDiff.tsx), and so does the match found
// (changesFind.tsx).

import type { DiffLine } from '@oyakata/core'

const same = (a: DiffLine | undefined, b: DiffLine | undefined): boolean => a?.kind === b?.kind && a?.text === b?.text

/** The place in `now` of the line at `at` in `before`, or of the one nearest to where it was. */
export function placeAfter(before: readonly DiffLine[], now: readonly DiffLine[], at: number): number {
  if (before === now || !now.length) return at
  const shorter = Math.min(before.length, now.length)
  let start = 0
  while (start < shorter && same(before[start], now[start])) start++
  if (at < start) return at
  let end = 0
  while (end < shorter - start && same(before[before.length - 1 - end], now[now.length - 1 - end])) end++
  if (at >= before.length - end) return at + now.length - before.length
  // Among the lines that changed: the same line, first one with the same lines beside it, then the nearest.
  let found: number | undefined
  let foundRank = Infinity
  for (let i = start; i < now.length - end; i++) {
    if (!same(before[at], now[i])) continue
    const strange = Number(!same(before[at - 1], now[i - 1])) + Number(!same(before[at + 1], now[i + 1]))
    const rank = Math.abs(i - at) + strange * (before.length + now.length)
    if (rank < foundRank) [found, foundRank] = [i, rank]
  }
  return found ?? Math.min(at, now.length - 1)
}
