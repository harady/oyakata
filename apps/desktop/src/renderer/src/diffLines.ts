import type { DiffLine } from '@oyakata/core'

/**
 * The lines of the file as changed from one to the other, whichever comes first, in the order of the
 * file. It ends where the diff leaves lines out: a comment cannot reach over them.
 */
export function linesBetween(lines: readonly DiffLine[], from: number, to: number): DiffLine[] {
  const step = to < from ? -1 : 1
  const chosen: DiffLine[] = []
  for (let i = from; i !== to + step; i += step) {
    const line = lines[i]
    if (!line || line.kind === 'gap') break
    if (line.newNo !== undefined) chosen.push(line)
  }
  return step < 0 ? chosen.reverse() : chosen
}
