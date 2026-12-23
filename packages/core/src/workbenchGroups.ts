// Headings that gather workbenches in the sidebar. A group is only a name a workbench carries: one with no
// group stays at the top as before, and nobody who makes no group sees any change.

import { cleanName } from './names.ts'
import type { AppState, Workbench } from './index.ts'

function withoutGroup(w: Workbench): Workbench {
  const { group: _group, ...rest } = w
  return rest
}

/** The groups' names, in the order of their first workbench in the arranged list (the order moved by hand). */
export function workbenchGroupNames(state: Pick<AppState, 'workbenches'>): string[] {
  const names: string[] = []
  for (const w of state.workbenches) if (w.group && !names.includes(w.group)) names.push(w.group)
  return names
}

/** Puts a workbench in the group of that name (made when new), or takes it out of its group (null). It goes next to the others of the group, unless `inPlace`. */
export function setWorkbenchGroup(state: AppState, id: string, group: string | null, inPlace = false): AppState {
  const clean = group === null ? '' : cleanName(group)
  if (group !== null && !clean) return state
  const w = state.workbenches.find((x) => x.id === id)
  if (!w || (w.group ?? '') === clean) return state
  const moved: Workbench = clean ? { ...w, group: clean } : withoutGroup(w)
  const rest = state.workbenches.filter((x) => x.id !== id)
  // Next to the others of its new group, so the arranged list keeps them together.
  const last = clean && !inPlace ? rest.map((x) => x.group).lastIndexOf(clean) : -1
  if (last < 0) return { ...state, workbenches: state.workbenches.map((x) => (x.id === id ? moved : x)) }
  rest.splice(last + 1, 0, moved)
  return { ...state, workbenches: rest }
}

/** Renames a group. A name another group has gathers both. */
export function renameWorkbenchGroup(state: AppState, from: string, to: string): AppState {
  const clean = cleanName(to)
  if (!clean || clean === from || !state.workbenches.some((w) => w.group === from)) return state
  return { ...state, workbenches: state.workbenches.map((w) => (w.group === from ? { ...w, group: clean } : w)) }
}

/** Takes a group away: its workbenches stay, outside any group. */
export function removeWorkbenchGroup(state: AppState, name: string): AppState {
  if (!state.workbenches.some((w) => w.group === name)) return state
  return { ...state, workbenches: state.workbenches.map((w) => (w.group === name ? withoutGroup(w) : w)) }
}

/** Moves a group above or below its neighbour in the order of the groups. */
export function moveWorkbenchGroup(state: AppState, name: string, down: boolean): AppState {
  const names = workbenchGroupNames(state)
  const at = names.indexOf(name)
  const other = names[at + (down ? 1 : -1)]
  if (at < 0 || other === undefined) return state
  const block = (n: string) => state.workbenches.filter((w) => w.group === n)
  const ids = new Set([...block(name), ...block(other)].map((w) => w.id))
  const swapped = [...block(down ? other : name), ...block(down ? name : other)]
  // The two blocks, one after the other, where the first of them began; the rest as they were.
  const first = state.workbenches.findIndex((w) => ids.has(w.id))
  const rest = state.workbenches.filter((w) => !ids.has(w.id))
  const before = state.workbenches.slice(0, first).length
  rest.splice(before, 0, ...swapped)
  return { ...state, workbenches: rest }
}
