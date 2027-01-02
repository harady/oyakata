// The files an agent changed, read from its own edit calls: which file, how
// many lines went in and out, and the lines themselves, to show as a diff in
// the chat. Nothing is read from disk; the edit's input says it all, and
// Claude Code's record of the edit adds where in the file it was.

export interface DiffLine {
  /** `gap`: lines left out between two parts of the change. */
  kind: 'add' | 'del' | 'ctx' | 'gap'
  text: string
  /** The line's number in the file before the change, when known (kept and removed lines). */
  oldNo?: number
  /** The line's number in the file after the change, when known (kept and added lines). */
  newNo?: number
}

/** One edit of one file. */
export interface FileEdit {
  path: string
  added: number
  removed: number
  /** The changed lines, with a little context; cut short for a very large change. */
  lines: DiffLine[]
  /** The edit wrote the whole file (a new file, or one written over). */
  whole?: boolean
}

/** Lines past this many are not compared line by line; they count as taken out and put in. */
const COMPARE_LIMIT = 400
/** At most this many lines of a diff are kept for the chat to show. */
const SHOW_LIMIT = 300

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** A line diff of two texts (longest common subsequence), as added, removed and kept lines. */
export function lineDiff(before: string, after: string): DiffLine[] {
  return compareLines(splitLines(before), splitLines(after))
}

function compareLines(a: string[], b: string[]): DiffLine[] {
  if (a.length > COMPARE_LIMIT || b.length > COMPARE_LIMIT) {
    return [...a.map((text) => ({ kind: 'del' as const, text })), ...b.map((text) => ({ kind: 'add' as const, text }))]
  }
  // lcs[i][j]: the common length of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'ctx', text: a[i]! })
      i++
      j++
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ kind: 'del', text: a[i++]! })
    else out.push({ kind: 'add', text: b[j++]! })
  }
  while (i < a.length) out.push({ kind: 'del', text: a[i++]! })
  while (j < b.length) out.push({ kind: 'add', text: b[j++]! })
  return out
}

function edit(path: string, lines: DiffLine[], whole?: boolean): FileEdit {
  return {
    path,
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
    lines: lines.slice(0, SHOW_LIMIT),
    ...(whole ? { whole: true } : {}),
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Unchanged lines kept on each side of a change. */
const AROUND = 3

/** The lines from the first that changed to the last, with a few around them, and the unchanged ones before and after those. */
function changedPart(a: string[], b: string[]): { lines: DiffLine[]; before: string[]; after: string[] } {
  const shared = Math.min(a.length, b.length)
  let start = 0
  while (start < shared && a[start] === b[start]) start++
  let tail = 0
  while (tail < shared - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const from = Math.max(0, start - AROUND)
  const skip = Math.max(0, tail - AROUND)
  return { lines: compareLines(a.slice(from, a.length - skip), b.slice(from, b.length - skip)), before: a.slice(0, from), after: a.slice(a.length - skip) }
}

/** ACP can send two whole files. Keep a little context so an edit near the end survives the display limit. */
export function acpEdit({ path, oldText, newText }: { path: string; oldText?: string; newText: string }): FileEdit {
  return edit(path, changedPart(splitLines(oldText ?? ''), splitLines(newText)).lines, oldText === undefined)
}

/**
 * The same change as text, for a card that asks to allow it: each line after its mark, and "…" for
 * unchanged lines left out, of which a `whole` one has none. One that takes the place of nothing
 * ends in an empty line where its text ends with a line break. Where only line breaks differ, they
 * are what is shown, and a carriage return that ends no line stays where it is.
 */
export function acpChangeText({ oldText, newText }: { oldText?: string; newText: string }, whole = false): string {
  const split = (text = '') => text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').slice(text ? 0 : 1)
  let part = changedPart(split(oldText), whole && !oldText ? newText.split('\n') : split(newText))
  if (oldText !== newText && part.lines.every((line) => line.kind === 'ctx')) part = changedPart(oldText?.split('\n') ?? [], newText.split('\n'))
  const { lines, before, after } = part
  const near = (at: number) => lines.slice(Math.max(0, at - AROUND), at + AROUND + 1).some((line) => line.kind !== 'ctx')
  const marks = { add: '+ ', del: '- ', ctx: '  ', gap: '' }
  const all = whole || lines.every((line) => line.kind === 'ctx')
  const around = (kept: string[]) => (whole ? kept.map((text) => marks.ctx + text) : kept.length ? ['…'] : [])
  return [...around(before), ...lines.flatMap((line, i) => {
    if (all || near(i)) return [marks[line.kind] + line.text]
    return near(i - 1) ? ['…'] : []
  }), ...around(after)].join('\n')
}

/** The edits a Claude Code call makes (Edit, MultiEdit, Write, NotebookEdit); empty for any other call. */
export function claudeEdits(name: string, input: unknown): FileEdit[] {
  if (!isRecord(input)) return []
  // A cell's new text; what it replaced comes with the record of the edit (see recordedCell).
  if (name === 'NotebookEdit') return str(input.notebook_path) ? [edit(str(input.notebook_path), input.edit_mode === 'delete' ? [] : lineDiff('', str(input.new_source)))] : []
  const path = str(input.file_path)
  if (!path) return []
  if (name === 'Edit') return [edit(path, lineDiff(str(input.old_string), str(input.new_string)))]
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const lines = input.edits.filter(isRecord).flatMap((e) => lineDiff(str(e.old_string), str(e.new_string)))
    return [edit(path, lines)]
  }
  if (name === 'Write') return [edit(path, splitLines(str(input.content)).map((text) => ({ kind: 'add' as const, text })), true)]
  return []
}

/**
 * The edits in a Codex patch (`*** Update File:`, `*** Add File:`,
 * `*** Delete File:` sections with `+` and `-` lines), one per file.
 */
export function patchEdits(patch: string): FileEdit[] {
  const out: FileEdit[] = []
  let current: { path: string; lines: DiffLine[]; whole?: boolean } | null = null
  const close = () => {
    if (current) out.push(edit(current.path, current.lines, current.whole))
    current = null
  }
  const lines = patch.replace(/\r\n?/g, '\n').split('\n')
  for (const [i, line] of lines.entries()) {
    const head = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(line)
    if (head) {
      close()
      const moved = head[1] === 'Update' && /^\*\*\* Move to: (.+)$/.exec(lines[i + 1] ?? '')
      const path = (moved && moved[1]!.trim()) || head[2]!.trim()
      current = { path, lines: [], ...(head[1] === 'Add' ? { whole: true } : {}) }
      continue
    }
    if (!current || line.startsWith('***') || line.startsWith('@@')) continue
    if (line.startsWith('+')) current.lines.push({ kind: 'add', text: line.slice(1) })
    else if (line.startsWith('-')) current.lines.push({ kind: 'del', text: line.slice(1) })
    else if (line.startsWith(' ')) current.lines.push({ kind: 'ctx', text: line.slice(1) })
  }
  close()
  return out
}

/** An edit as Claude Code recorded it once done: its lines with their numbers, and how many went in and out. */
export interface RecordedPatch {
  lines: DiffLine[]
  added: number
  removed: number
}

/**
 * An edit from Claude Code's record of it (`toolUseResult.structuredPatch`: parts of
 * `oldStart`, `newStart` and lines marked " ", "-" or "+"), with each line's numbers in the
 * file. Parts apart in the file are parted by a `gap` line. The counts are of the whole
 * change, which can differ from the call's input (a file written over, `replace_all`); the
 * lines are cut short for a very large change. Null when the record holds no such parts.
 */
export function recordedPatch(patch: unknown): RecordedPatch | null {
  if (!Array.isArray(patch) || !patch.length) return null
  const lines: DiffLine[] = []
  let added = 0
  let removed = 0
  for (const part of patch) {
    if (!isRecord(part) || !Array.isArray(part.lines)) return null
    let oldNo = typeof part.oldStart === 'number' ? part.oldStart : NaN
    let newNo = typeof part.newStart === 'number' ? part.newStart : NaN
    if (!Number.isFinite(oldNo) || !Number.isFinite(newNo)) return null
    const keep = lines.length < SHOW_LIMIT
    if (keep && lines.length) lines.push({ kind: 'gap', text: '' })
    for (const raw of part.lines) {
      if (typeof raw !== 'string') continue
      const mark = raw[0]
      // A file with Windows line ends keeps them in its lines.
      const text = raw.slice(1).replace(/\r$/, '')
      let line: DiffLine | null = null
      if (mark === '+') {
        added++
        line = { kind: 'add', text, newNo: newNo++ }
      } else if (mark === '-') {
        removed++
        line = { kind: 'del', text, oldNo: oldNo++ }
      } else if (mark === ' ') line = { kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ }
      // "\ No newline at end of file" and the like say nothing about the lines.
      if (line && keep && lines.length < SHOW_LIMIT) lines.push(line)
    }
  }
  return lines.length ? { lines, added, removed } : null
}

/** A notebook's edit from Claude Code's record of it: the cell's lines, with no numbers, as a notebook is not read by line. */
export function recordedCell(result: unknown): RecordedPatch | null {
  if (!isRecord(result) || typeof result.notebook_path !== 'string' || typeof result.new_source !== 'string' || result.error) return null
  const old = result.edit_mode === 'insert' ? '' : str(result.old_source)
  const lines = lineDiff(old, result.edit_mode === 'delete' ? '' : result.new_source)
  const { added, removed, lines: shown } = edit('', lines)
  return shown.length ? { lines: shown, added, removed } : null
}

/** The files a turn changed, each with its lines added and removed and its edits in order. */
export interface ChangedFile {
  path: string
  added: number
  removed: number
  edits: FileEdit[]
}

/** Edits gathered by file, in the order the files were first changed. */
export function changedFiles(edits: readonly FileEdit[]): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>()
  for (const e of edits) {
    const file = byPath.get(e.path) ?? { path: e.path, added: 0, removed: 0, edits: [] }
    file.added += e.added
    file.removed += e.removed
    file.edits.push(e)
    byPath.set(e.path, file)
  }
  return [...byPath.values()]
}
