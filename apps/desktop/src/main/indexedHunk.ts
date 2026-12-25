import { createHash } from 'node:crypto'

export const HUNK_TEXT_MAX = 1024 * 1024
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
const BLOB_ID = '(?:[a-f0-9]{40}|[a-f0-9]{64})'
const REGULAR_PAIR = new RegExp(`^index (${BLOB_ID})\\.\\.(${BLOB_ID}) 100(?:644|755)$`)

interface IndexedDiff {
  revision: string
  before: string
  after: string
  paths: string
  hunks: string[]
}

/** The diff of one regular, still-tracked text file, with no rename or mode change. */
export function indexedDiff(text: string): IndexedDiff | null {
  if (!text || Buffer.byteLength(text) > HUNK_TEXT_MAX || /[\0\uFFFD]/.test(text)) return null
  const [header, ...hunks] = text.split(/(?=^@@ -)/m)
  const lines = header?.split('\n') ?? []
  const pair = REGULAR_PAIR.exec(lines[1] ?? '')
  if (!pair || !hunks.length || lines.length !== 5 || !lines[0]?.startsWith('diff --git ') ||
    !lines[2]?.startsWith('--- ') || !lines[3]?.startsWith('+++ ') || !hunks.every((hunk) => HUNK_HEADER.test(hunk))) return null
  const [, before, after] = pair
  if (!before || !after || /^0+$/.test(before) || /^0+$/.test(after)) return null
  return { revision: createHash('sha256').update(text).digest('hex'), before, after,
    paths: `${lines[0]}\n${lines[2]}\n${lines[3]}\n`, hunks }
}

function fileLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

function marked(lines: readonly string[], mark: '-' | '+'): string {
  return lines.map((line) => mark + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n')).join('')
}

/** A hunk's lines on both sides, and where each side starts (0 for the first line). */
function hunkSides(hunk: string): { before: string[]; after: string[]; oldFrom: number; newFrom: number } | null {
  const [header, ...body] = fileLines(hunk)
  const bounds = HUNK_HEADER.exec(header ?? '')
  if (!bounds) return null
  const before: string[] = []
  const after: string[] = []
  let previous = ''
  for (const line of body) {
    const mark = line[0]
    if (mark === ' ' || mark === '-') before.push(line.slice(1))
    if (mark === ' ' || mark === '+') after.push(line.slice(1))
    if (mark === '\\' && (previous === ' ' || previous === '+' || previous === '-')) {
      if (previous !== '+') before[before.length - 1] = before.at(-1)!.slice(0, -1)
      if (previous !== '-') after[after.length - 1] = after.at(-1)!.slice(0, -1)
    } else if (mark !== ' ' && mark !== '-' && mark !== '+') return null
    previous = mark ?? ''
  }
  const oldCount = Number(bounds[2] ?? 1)
  const newCount = Number(bounds[4] ?? 1)
  if (before.length !== oldCount || after.length !== newCount) return null
  return { before, after, oldFrom: Number(bounds[1]) - (oldCount ? 1 : 0), newFrom: Number(bounds[3]) - (newCount ? 1 : 0) }
}

/** Replace a single hunk in the index preimage, then give Git a patch anchored at both ends. */
export function indexedHunkPatch(diff: IndexedDiff, blob: string, choice: number, reverse: boolean): string | null {
  const hunk = diff.hunks[choice]
  if (!hunk || Buffer.byteLength(blob) > HUNK_TEXT_MAX || /[\0\uFFFD]/.test(blob)) return null
  const sides = hunkSides(hunk)
  if (!sides) return null
  const source = reverse ? sides.after : sides.before
  const target = reverse ? sides.before : sides.after
  const from = reverse ? sides.newFrom : sides.oldFrom
  const original = fileLines(blob)
  if (from < 0 || from + source.length > original.length || !source.every((line, i) => line === original[from + i])) return null
  const next = [...original.slice(0, from), ...target, ...original.slice(from + source.length)]
  // A context-only hunk or malformed contents must not stage anything.
  if (next.join('') === blob) return null
  const boundsFor = (count: number) => `${count ? 1 : 0},${count}`
  return diff.paths + `@@ -${boundsFor(original.length)} +${boundsFor(next.length)} @@\n` + marked(original, '-') + marked(next, '+')
}

/**
 * The file without one hunk of its diff (`hunk`, as Git gave it): the lines it took out are back, those
 * it put in are gone, and every other byte stays. Null when the hunk is not in the file as it is.
 * `checkedOut`: the file before its changes, as Git writes it. It says how lines end when the file, as
 * it is, has none to go by.
 */
export function withoutHunk(file: Buffer, hunk: string, checkedOut: Buffer): Buffer | null {
  const sides = hunkSides(hunk)
  if (!sides) return null
  // One character for each byte, so that what is not compared is not turned into something else.
  const inBytes = (lines: string[]) => lines.map((line) => Buffer.from(line, 'utf8').toString('latin1'))
  const now = fileLines(file.toString('latin1'))
  const before = inBytes(sides.before)
  const after = inBytes(sides.after)
  const { newFrom, oldFrom } = sides
  // Where Git keeps \n for a file written with \r\n, its diff says \n too.
  const asGit = (line: string) => line.replace(/\r\n$/, '\n')
  const ends = { crlf: false, lf: false }
  for (const [i, line] of after.entries()) {
    const there = now[newFrom + i]
    if (there === undefined || (there !== line && asGit(there) !== line)) return null
    if (there !== line) ends.crlf = true
    else if (/(?:^|[^\r])\n$/.test(line)) ends.lf = true
  }
  if (newFrom < 0 || newFrom > now.length) return null
  // The hunk's own lines say it first, then the rest of the file, then Git.
  const asWritten = fileLines(checkedOut.toString('latin1'))
  const elsewhere = ends.crlf || ends.lf ? [] : now.filter((line) => line.endsWith('\n'))
  const byGit = elsewhere.length === 0 || elsewhere.some((line) => line.endsWith('\r\n'))
  const putBack = (line: string, i: number) => {
    if (!line.endsWith('\n') || line.endsWith('\r\n')) return line
    const crlf = line.slice(0, -1) + '\r\n'
    return ends.crlf || (!ends.lf && byGit && asWritten[oldFrom + i] === crlf) ? crlf : line
  }
  // Kept lines are the file's own: only the others are put back.
  const lines = hunk.split('\n').slice(1)
  const next: string[] = []
  let old = 0
  let at = newFrom
  for (const { 0: mark } of lines) {
    if (mark === ' ') {
      next.push(now[at++]!)
      old++
    } else if (mark === '+') at++
    else if (mark === '-') {
      next.push(putBack(before[old]!, old))
      old++
    }
  }
  return Buffer.from([...now.slice(0, newFrom), ...next, ...now.slice(newFrom + after.length)].join(''), 'latin1')
}
