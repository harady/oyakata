/** What the Changes panel offers first. */
export type NextStep = 'commit' | 'pull' | 'push' | 'pr'

export interface NextInput {
  /** Whether a merge or a rebase is under way, which has a button of its own to go on. */
  inOperation: boolean
  dirty: boolean
  ahead: number
  behind: number
  /** Whether the checkout has a commit and an origin to push to. */
  published: boolean
  github: boolean
  isDefault: boolean
}

/**
 * The one step that comes next, from the state of the checkout: commit what changed, bring in what
 * origin has, push what it lacks, and then open a pull request if there is none. Null when there is
 * nothing left to do, while a merge or a rebase is under way, or when a step cannot be told yet (`pullRequest` is unknown while GitHub is asked).
 */
export function nextStep(state: NextInput, pullRequest: 'unknown' | 'none' | 'exists'): NextStep | null {
  if (state.inOperation) return null
  if (state.dirty) return 'commit'
  if (!state.published) return null
  if (state.behind > 0) return 'pull'
  if (state.ahead > 0) return 'push'
  if (state.github && !state.isDefault && pullRequest === 'none') return 'pr'
  return null
}
