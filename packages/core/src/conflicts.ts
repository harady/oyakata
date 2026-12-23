// The places of a file where Git left both sides of a clash for a person to choose between.

/** One such place, by the numbers (from 1) of its marker lines. */
export interface ConflictPlace {
  start: number
  /** Where the common ancestor begins, when Git was set to write it (diff3, zdiff3). */
  base?: number
  middle: number
  end: number
  /** What Git wrote after the first and the last marker: a branch, "HEAD", a commit. */
  current: string
  incoming: string
}

export type ConflictChoice = 'current' | 'incoming' | 'both'

export interface Conflicts {
  places: ConflictPlace[]
  /** The first line of what looks like a clash but is not whole: nothing is offered there. */
  broken: number | null
}

const MARK = /^(<{7,}|>{7,}|\|{7,}|={7,})(?: (.*))?$/

/**
 * Reads the markers of a file. A place is only given when it is whole: one start, one middle and
 * one end, in that order. Markers of another length inside it are its text, as Git writes those of
 * an ancestor that clashed itself. Anything else (a marker missing, a clash inside a clash, two
 * middles) is not guessed at.
 */
export function readConflicts(lines: readonly string[]): Conflicts {
  const places: ConflictPlace[] = []
  let broken: number | null = null
  const wrong = (line: number) => { broken ??= line }
  let open: { start: number; size: number; current: string; base?: number; middle?: number; depth: number; whole: boolean } | null = null
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!
    const sign = text[0]
    if (sign !== '<' && sign !== '>' && sign !== '|' && sign !== '=') continue
    const found = MARK.exec(text.endsWith('\r') ? text.slice(0, -1) : text)
    if (!found) continue
    const size = found[1]!.length
    const label = found[2]?.trim() ?? ''
    const line = i + 1
    if (!open) {
      if (sign === '<') open = { start: line, size, current: label, depth: 1, whole: true }
      // A line of "=" alone also underlines a title.
      else if (sign !== '=') wrong(line)
      continue
    }
    if (size !== open.size) continue
    if (sign === '<') {
      open.depth++
      open.whole = false
    } else if (sign === '|') {
      if (open.base !== undefined || open.middle !== undefined) open.whole = false
      open.base = line
    } else if (sign === '=') {
      if (open.middle !== undefined) open.whole = false
      open.middle = line
    } else if (--open.depth === 0) {
      if (open.whole && open.middle !== undefined) {
        places.push({ start: open.start, ...(open.base === undefined ? {} : { base: open.base }), middle: open.middle, end: line, current: open.current, incoming: label })
      } else wrong(open.start)
      open = null
    }
  }
  if (open) wrong(open.start)
  return { places, broken }
}

/** The lines that stand in a place once a side is chosen: with both, the current one first. The ancestor is never kept. */
export function chosenLines(lines: readonly string[], place: ConflictPlace, choice: ConflictChoice): string[] {
  const current = lines.slice(place.start, (place.base ?? place.middle) - 1)
  const incoming = lines.slice(place.middle, place.end - 1)
  return choice === 'current' ? current : choice === 'incoming' ? incoming : [...current, ...incoming]
}
