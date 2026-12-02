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

/** Replace a single hunk in the index preimage, then give Git a patch anchored at both ends. */
export function indexedHunkPatch(diff: IndexedDiff, blob: string, choice: number, reverse: boolean): string | null {
  const hunk = diff.hunks[choice]
  if (!hunk || Buffer.byteLength(blob) > HUNK_TEXT_MAX || /[\0\uFFFD]/.test(blob)) return null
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
  const source = reverse ? after : before
  const target = reverse ? before : after
  const from = Number(bounds[reverse ? 3 : 1]) - (source.length ? 1 : 0)
  const original = fileLines(blob)
  if (from < 0 || from + source.length > original.length || !source.every((line, i) => line === original[from + i])) return null
  const next = [...original.slice(0, from), ...target, ...original.slice(from + source.length)]
  // A context-only hunk or malformed contents must not stage anything.
  if (next.join('') === blob) return null
  const boundsFor = (count: number) => `${count ? 1 : 0},${count}`
  return diff.paths + `@@ -${boundsFor(original.length)} +${boundsFor(next.length)} @@\n` + marked(original, '-') + marked(next, '+')
}
