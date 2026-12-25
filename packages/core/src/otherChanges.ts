// Whose lines go when a Claude Code chat's code is put back: what a file holds that Claude's own edits
// did not put there. Claude Code records each edit with the file as it was before it, so what
// changed between one edit and the next, or after the last, was changed by something else: the
// person, another session, a command.

import { lineDiff } from './fileChanges.ts'

/** Lines added and taken out by others; 'some' when they changed it and it is not known by how much. */
export type OtherChanges = { added: number; removed: number } | 'some'

/** Past this many lines apart, two texts are not compared line by line (as lineDiff does not). */
const COMPARED = 400

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const linesOf = (text: string): string[] => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** How two texts differ, in lines; null when they do not (how their lines end does not count). */
export function linesApart(before: string, after: string): OtherChanges | null {
  const a = linesOf(before)
  const b = linesOf(after)
  let from = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  let end = 0
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const [x, y] = [a.slice(from, a.length - end), b.slice(from, b.length - end)]
  if (!x.length && !y.length) return null
  if (!x.length || !y.length) return { added: y.length, removed: x.length }
  if (x.length > COMPARED || y.length > COMPARED) return 'some'
  // With a line end each, so that empty lines are lines too.
  const lines = lineDiff(x.map((l) => l + '\n').join(''), y.map((l) => l + '\n').join(''))
  return { added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length }
}

/** An edit as Claude Code records it with its result: the file before it (null: a new one) and after it; `undefined` where that is not said. */
function recordedEdit(result: unknown): { path: string; before?: string | null; after?: string } | null {
  if (!isRecord(result)) return null
  if (typeof result.notebook_path === 'string' && typeof result.updated_file === 'string') {
    if (result.error) return null
    return { path: result.notebook_path, after: result.updated_file, ...(typeof result.original_file === 'string' ? { before: result.original_file } : {}) }
  }
  if (typeof result.filePath !== 'string' || !Array.isArray(result.structuredPatch)) return null
  const path = result.filePath
  const before = typeof result.originalFile === 'string' || result.originalFile === null ? result.originalFile : undefined
  if (typeof result.content === 'string') return { path, before, after: result.content }
  const { oldString, newString, replaceAll } = result
  if (typeof before !== 'string' || typeof oldString !== 'string' || typeof newString !== 'string' || !oldString || !before.includes(oldString)) return { path, before }
  return { path, before, after: replaceAll === true ? before.split(oldString).join(newString) : before.replace(oldString, () => newString) }
}

interface Known {
  /** What Claude's last edit left; undefined when its record does not say. */
  after?: string
  /** That edit was made from the message on. */
  since: boolean
  others: OtherChanges | null
}

const both = (one: OtherChanges | null, other: OtherChanges | null): OtherChanges | null =>
  !one || !other ? one ?? other : one === 'some' || other === 'some' ? 'some' : { added: one.added + other.added, removed: one.removed + other.removed }

// Windows names one file in more than one way.
const key = (path: string): string => (/^[a-z]:/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path)

/** Reads a conversation's record line by line for what others changed in its files from a message of the person's on. */
export class OtherChangesReader {
  private readonly files = new Map<string, Known>()
  private readonly messageId: string
  private begun = false

  constructor(messageId: string) {
    this.messageId = messageId
  }

  line(line: string): void {
    const message = !this.begun && line.includes(this.messageId)
    if (!message && !line.includes('"structuredPatch"') && !line.includes('"updated_file"')) return
    let entry: { uuid?: unknown; toolUseResult?: unknown }
    try {
      entry = JSON.parse(line) as typeof entry
    } catch {
      return
    }
    if (entry.uuid === this.messageId) this.begun = true
    const edit = recordedEdit(entry.toolUseResult)
    if (!edit) return
    const known = this.files.get(key(edit.path))
    // What changed before its first edit from the message on may be from before the message: that stays.
    const between = known?.since && known.after !== undefined && typeof edit.before === 'string' ? linesApart(known.after, edit.before) : null
    this.files.set(key(edit.path), { since: this.begun, others: both(known?.others ?? null, between), ...(edit.after === undefined ? {} : { after: edit.after }) })
  }

  /** What others changed in a file that holds `now`; null when nothing, or when it cannot be told. */
  of(path: string, now: string): OtherChanges | null {
    const known = this.files.get(key(path))
    if (!known) return null
    const last = known.after === undefined ? null : linesApart(known.after, now)
    // Not edited by Claude since: some of what is different may be from before the message.
    if (!known.since) return last && 'some'
    return both(known.others, last)
  }
}
