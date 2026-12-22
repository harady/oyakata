/** Who last changed a line, and in which commit. */
export interface BlamedLine {
  author: string
  /** Seconds since 1970. */
  time: number
  summary: string
}

/** A line of a file as `git blame --porcelain` gave it: its text, and who changed it (null when it is not committed). */
export interface BlameRow {
  text: string
  by: BlamedLine | null
}

export function parseBlame(out: string): BlameRow[] {
  const commits = new Map<string, BlamedLine>()
  const rows: BlameRow[] = []
  let sha = ''
  for (const line of out.split('\n')) {
    if (line.startsWith('\t')) {
      const by = commits.get(sha)
      rows.push({ text: line.slice(1).replace(/\r$/, ''), by: by && !/^0+$/.test(sha) ? by : null })
      continue
    }
    const head = /^([0-9a-f]{40,64}) \d+ \d+/.exec(line)
    if (head) {
      sha = head[1]!
      // Said in full only the first time a commit shows.
      if (!commits.has(sha)) commits.set(sha, { author: '', time: 0, summary: '' })
      continue
    }
    const commit = commits.get(sha)
    if (!commit) continue
    if (line.startsWith('author ')) commit.author = line.slice(7)
    else if (line.startsWith('author-time ')) commit.time = Number(line.slice(12))
    else if (line.startsWith('summary ')) commit.summary = line.slice(8)
  }
  return rows
}

/** The part of the text one edit replaces (lines and columns from 1), and what it puts there. */
export interface LineEdit {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  text: string
}

/** A line of the text being edited: which line it was when it was opened (null once written or changed), and how long it is. */
export interface TrackedLine {
  from: number | null
  length: number
}

export const trackLines = (lines: readonly string[]): TrackedLine[] => lines.map((l, from) => ({ from, length: l.length }))

/** The lines after an edit: one left whole keeps where it came from, wherever it moved. */
export function shiftLines(lines: readonly TrackedLine[], edit: LineEdit): TrackedLine[] {
  const { startLineNumber, startColumn, endLineNumber, endColumn } = edit.range
  const first = lines[startLineNumber - 1]!
  const last = lines[endLineNumber - 1]!
  const added = edit.text.split(/\r\n|\r|\n/)
  // What stays of the first line before the edit, and of the last one after it.
  const before = startColumn - 1
  const after = last.length - (endColumn - 1)
  const made: TrackedLine[] = added.map((text, i) => ({ from: null, length: text.length + (i === 0 ? before : 0) + (i === added.length - 1 ? after : 0) }))
  const head = added[0] === '' && before === first.length && (added.length > 1 || after === 0)
  if (head) made[0]!.from = first.from
  const tail = added.at(-1) === '' && endColumn === 1 && (added.length > 1 || before === 0)
  if (tail && !(head && first === last)) made[made.length - 1]!.from = last.from
  // Joined, not spliced in: a long paste is more lines than a call takes arguments.
  return lines.slice(0, startLineNumber - 1).concat(made, lines.slice(endLineNumber))
}
