import { lineDiff, type DiffLine } from '@oyakata/core'

/** Preserve the numbers on both sides while treating matching trimmed lines as context. */
export function withoutTrimChanges(lines: readonly DiffLine[]): readonly DiffLine[] {
  const result: DiffLine[] = []
  let start = 0
  const flush = (end: number) => {
    if (start === end) return
    const run = lines.slice(start, end)
    const before = run.filter((line) => line.kind === 'del')
    const after = run.filter((line) => line.kind === 'add')
    if (!before.length || !after.length) {
      result.push(...run)
      return
    }
    // Encode each line so an embedded carriage return stays part of that line.
    const trimmed = (side: DiffLine[]) => side.map((line) => JSON.stringify(line.text.trim())).join('\n')
    let oldIndex = 0
    let newIndex = 0
    for (const line of lineDiff(trimmed(before), trimmed(after))) {
      if (line.kind === 'del') result.push(before[oldIndex++]!)
      else if (line.kind === 'add') result.push(after[newIndex++]!)
      else {
        const oldLine = before[oldIndex++]!
        const newLine = after[newIndex++]!
        result.push({ kind: 'ctx', text: newLine.text, oldNo: oldLine.oldNo, newNo: newLine.newNo })
      }
    }
  }
  lines.forEach((line, index) => {
    if (line.kind === 'add' || line.kind === 'del') return
    flush(index)
    result.push(line)
    start = index + 1
  })
  flush(lines.length)
  return result
}
