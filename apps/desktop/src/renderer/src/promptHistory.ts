// ↑ and ↓ in the message box walk through what the person sent before, as in a terminal. Only a box
// that is empty, or still holds what the walk put there, is written over: words being typed stay.

export interface PromptWalk {
  sessionId: string
  /** The prompts as the walk began, oldest first. */
  list: readonly string[]
  /** The one in the box. */
  at: number
}

/** The prompts to walk through: as a box holds them, none twice in a row. */
const walkable = (prompts: readonly string[]): string[] =>
  prompts.map((p) => p.replace(/\r\n?/g, '\n')).filter((p, i, all) => p.trim() && p !== all[i - 1])

/**
 * One press of ↑ (`step` -1) or ↓ with `value` in the box: what the box is to hold, and the walk from
 * then on. Null when the key is not for the walk, which ends it.
 */
export function walkPrompts(walk: PromptWalk | null, prompts: () => readonly string[], sessionId: string, value: string, step: -1 | 1): { walk: PromptWalk | null; text: string } | null {
  if (walk && walk.sessionId === sessionId && value === walk.list[walk.at]) {
    const at = walk.at + step
    // Past the newest, the box is empty again, as it was.
    if (at >= walk.list.length) return { walk: null, text: '' }
    return at < 0 ? { walk, text: value } : { walk: { ...walk, at }, text: walk.list[at]! }
  }
  if (step === 1 || value !== '') return null
  const list = walkable(prompts())
  const at = list.length - 1
  return at < 0 ? null : { walk: { sessionId, list, at }, text: list[at]! }
}
