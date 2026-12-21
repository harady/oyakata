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

/**
 * Keeps each line's author on its line as the text is edited: a line written or changed has none,
 * and the lines after it move with it. `length` says how long a line was before the edit.
 */
export function shiftBlame(lines: (BlamedLine | null)[], edit: LineEdit): void {
  const { startLineNumber: first, startColumn, endLineNumber: last, endColumn } = edit.range
  const added = edit.text.split('\n')
  const made: (BlamedLine | null)[] = Array.from({ length: added.length }, () => null)
  // Whole lines put in before or after a line leave that line as it was.
  if (first === last && startColumn === endColumn && added.length > 1) {
    if (startColumn === 1 && added.at(-1) === '') made[made.length - 1] = lines[first - 1] ?? null
    else if (added[0]!.replace(/\r$/, '') === '' && endColumn === Number.MAX_SAFE_INTEGER) made[0] = lines[first - 1] ?? null
  }
  lines.splice(first - 1, last - first + 1, ...made)
}
