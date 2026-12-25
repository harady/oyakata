// What changed inside a line: a line removed and the one added in its place, told apart word by word.

import type { DiffLine } from '@oyakata/core'
import { diffRows } from './diffRows.ts'

/** Parts of a line's text, from `start` up to `end`. */
export type WordMarks = readonly { start: number; end: number }[]

/** A number whole (1.08, 1,000), a word, spaces together, or one sign. Chinese and Japanese are written without spaces: a character each. */
const PARTS = /\p{Nd}+(?:,\p{Nd}{3}(?!\p{Nd}))*(?:\.\p{Nd}+)+|\p{Nd}+(?:,\p{Nd}{3}(?!\p{Nd}))+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])[\p{L}\p{M}\p{N}_])+|\s+|[^]/gu
/** Lines with more to compare than this (words of one by words of the other) are marked from the first difference to the last. */
const COMPARED_MAX = 40_000
/** The same for all the lines of a diff: past it, the rest are marked from the first difference to the last. */
const COMPARED_IN_ALL = 4_000_000
/** A line longer than this (a file made by a tool, say) is not looked into. */
const LINE_MAX = 5_000
/** Less than this part of the longer line kept, they are two lines rather than one that changed: marks all over say nothing. */
const KEPT_LEAST = 0.5

const weight = (part: string) => part.trim().length

/**
 * What differs between two lines, in each; null when they have too little in common for it to say
 * anything. `budget`: how much may still be compared in the diff they are of.
 */
export function changedWords(before: string, after: string, budget = { left: COMPARED_IN_ALL }): { before: WordMarks; after: WordMarks } | null {
  if (before.length > LINE_MAX || after.length > LINE_MAX) return null
  const a = before.match(PARTS) ?? []
  const b = after.match(PARTS) ?? []
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const n = a.length - head - tail
  const m = b.length - head - tail
  const keptA = a.map((_, i) => i < head || i >= a.length - tail)
  const keptB = b.map((_, i) => i < head || i >= b.length - tail)
  if (n && m && n * m <= Math.min(COMPARED_MAX, budget.left)) {
    budget.left -= n * m
    // The longest run of parts both have, in order.
    const wide = m + 1
    const longest = new Uint32Array((n + 1) * wide)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      longest[i * wide + j] = a[head + i] === b[head + j]
        ? longest[(i + 1) * wide + j + 1]! + 1 + weight(a[head + i]!) * 2
        : Math.max(longest[(i + 1) * wide + j]!, longest[i * wide + j + 1]!)
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[head + i] === b[head + j]) keptA[head + i++] = keptB[head + j++] = true
      else if (longest[(i + 1) * wide + j]! >= longest[i * wide + j + 1]!) i++
      else j++
    }
  }
  const all = Math.max(...[a, b].map((parts) => parts.reduce((sum, part) => sum + weight(part), 0)))
  const kept = a.reduce((sum, part, i) => sum + (keptA[i] ? weight(part) : 0), 0)
  if (!all || kept / all < KEPT_LEAST) return null
  return { before: marksOf(a, keptA), after: marksOf(b, keptB) }
}

function marksOf(parts: readonly string[], kept: readonly boolean[]): WordMarks {
  const marks: { start: number; end: number }[] = []
  let at = 0
  /** Where the last mark ends, while only spaces follow it: words changed side by side are one mark. */
  let near = false
  parts.forEach((part, i) => {
    const end = at + part.length
    const last = marks[marks.length - 1]
    if (!kept[i]) {
      if (last && near) last.end = end
      else marks.push({ start: at, end })
      near = true
    } else if (part.trim()) near = false
    at = end
  })
  return marks
}

/** The marks of each line of a diff that was changed rather than only removed or added. */
export function changedWordsOf(lines: readonly DiffLine[]): ReadonlyMap<number, WordMarks> {
  const marks = new Map<number, WordMarks>()
  const budget = { left: COMPARED_IN_ALL }
  for (const { left, right } of diffRows(lines)) {
    if (left === undefined || right === undefined || left === right) continue
    const found = changedWords(lines[left]!.text, lines[right]!.text, budget)
    if (!found) continue
    if (found.before.length) marks.set(left, found.before)
    if (found.after.length) marks.set(right, found.after)
  }
  return marks
}
