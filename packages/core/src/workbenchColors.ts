// A colour for each workbench: a small dot before its name, and beside each session it is open in,
// so which workbench a session is open in is seen at a glance. Eight colours that tell apart; a
// workbench takes the first one no other has when it is made (the first ones read back from an
// older save take theirs in order), and its menu changes it. Saved by the colour's name only
// (anything else read back is dropped).

import type { AppState, Workbench } from './index.ts'

export const WORKBENCH_COLORS = ['orange', 'violet', 'green', 'blue', 'pink', 'teal', 'red', 'yellow'] as const
export type WorkbenchColor = (typeof WORKBENCH_COLORS)[number]

export const isWorkbenchColor = (value: unknown): value is WorkbenchColor =>
  typeof value === 'string' && (WORKBENCH_COLORS as readonly string[]).includes(value)

/** The first colour none of `others` has; all taken, round again from the first. */
export function nextWorkbenchColor(others: readonly Pick<Workbench, 'color'>[]): WorkbenchColor {
  const taken = new Set(others.flatMap((w) => (w.color ? [w.color] : [])))
  return WORKBENCH_COLORS.find((c) => !taken.has(c)) ?? WORKBENCH_COLORS[others.length % WORKBENCH_COLORS.length]!
}

/** Gives each workbench without a colour the next free one (an older save has none). */
export function withWorkbenchColors<W extends Pick<Workbench, 'color'>>(workbenches: readonly W[]): W[] {
  const out: W[] = []
  for (const w of workbenches) out.push(w.color ? w : { ...w, color: nextWorkbenchColor([...workbenches.filter((x) => x.color), ...out]) })
  return out
}

/** Sets a workbench's colour. */
export function setWorkbenchColor(state: AppState, id: string, color: WorkbenchColor): AppState {
  if (!state.workbenches.some((w) => w.id === id)) return state
  return { ...state, workbenches: state.workbenches.map((w): Workbench => (w.id === id ? { ...w, color } : w)) }
}
