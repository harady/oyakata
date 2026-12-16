// What Claude Code's auto mode says of a tool call it did not let run. The call comes back as
// failed, with a long text written to the agent (what else it may try, when to stop and ask).
// The person reading the chat needs two things from it: that auto mode stopped the call, and why.

export interface AutoModeBlock {
  /** 'blocked': judged unsafe. 'unchecked': the check gave no usable answer, so the call was not run. */
  kind: 'blocked' | 'unchecked'
  /** Why, in auto mode's own words, when it gave a reason. */
  reason?: string
}

const BLOCKED = /^Permission for this action (?:was|has been) denied by the Claude Code auto mode classifier\.(?:\s*Reason:\s*([\s\S]*?)(?=\.?\s+If you have other tasks\b|$))?/
const UNCHECKED = /^(?:\S[^\n]{0,120} is temporarily unavailable(?: \([^)\n]*\))?, so auto mode cannot determine the safety of |Auto mode could not evaluate this action\b)/
/** Words that stand where a reason would be, and give none. */
const NO_REASON = /^Blocked by classifier$|\bgave no explanation\b/i

/** How auto mode stopped a call, read from the call's error; null for any other error. */
export function autoModeBlockOf(error: string): AutoModeBlock | null {
  const blocked = BLOCKED.exec(error)
  if (blocked) {
    const reason = (blocked[1] ?? '').replace(/\s+/g, ' ').replace(/\.$/, '').trim()
    return { kind: 'blocked', ...(reason && !NO_REASON.test(reason) ? { reason } : {}) }
  }
  return UNCHECKED.test(error) ? { kind: 'unchecked' } : null
}
