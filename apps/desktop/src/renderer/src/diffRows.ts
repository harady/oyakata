import type { DiffLine } from '@oyakata/core'

/**
 * A row of a diff side by side: the line before on the left and after on the right. A line kept is on both;
 * removed lines pair with the added lines that follow them, one for one, and the rest have nothing beside.
 */
export interface DiffRow {
  left?: number
  right?: number
  gap?: number
}

export function diffRows(lines: readonly DiffLine[]): DiffRow[] {
  const rows: DiffRow[] = []
  for (let i = 0; i < lines.length; ) {
    const kind = lines[i]!.kind
    if (kind === 'gap') rows.push({ gap: i++ })
    else if (kind !== 'del' && kind !== 'add') rows.push({ left: i, right: i++ })
    else {
      const dels: number[] = []
      const adds: number[] = []
      while (i < lines.length && lines[i]!.kind === 'del') dels.push(i++)
      while (i < lines.length && lines[i]!.kind === 'add') adds.push(i++)
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] })
    }
  }
  return rows
}
