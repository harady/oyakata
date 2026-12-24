// What Auto-fix writes to an agent about its session's pull request (its failing checks, new review
// comments, a conflict with the base branch), read back, so the chat can say in a line what was asked
// instead of showing a long message as if the person had typed it.

import { CONFLICTS_END, REVIEW_COMMENTS_END } from './pullRequestAutoFix.ts'
import { FIX_CHECKS_END, OUTSIDE_BEGIN, OUTSIDE_END, OUTSIDE_NOTE } from './pullRequestChecks.ts'

export interface PullRequestAsk {
  kind: 'checks' | 'review' | 'conflicts'
  number: number
  /** What it is about, one a line: the failing checks, or where each comment is. */
  about: string[]
}

const LEADS: readonly [PullRequestAsk['kind'], RegExp, string, string][] = [
  ['checks', /^Look into the failing checks of pull request #(\d+)[^\n]*, and fix only the failures this branch caused\.\n/, `\n\n${OUTSIDE_NOTE}\n${OUTSIDE_BEGIN}\nFailing checks:\n`, `\n${OUTSIDE_END}\n\n${FIX_CHECKS_END}`],
  ['review', /^New review comments came in on pull request #(\d+)[^\n]*\. Look at each and answer it\.\n/, '\n\nReview comments:\n', `\n\n${REVIEW_COMMENTS_END}`],
  ['conflicts', /^Pull request #(\d+)[^\n]*, conflicts with its base branch[^\n]*\. Resolve the conflicts\.\n/, '', ` ${CONFLICTS_END}`],
]

/**
 * The reverse of fixChecksMessage (as Auto-fix has it: with what others wrote marked as such),
 * reviewCommentsMessage and conflictsMessage. Null for anything else: only the whole message counts,
 * from its first words to its last, so what a person writes around one is never hidden behind it. So is
 * the one Fix failing checks puts in the message box, which the person reads, may change, and sends.
 */
export function parsePullRequestAsk(text: string): PullRequestAsk | null {
  const whole = text.trimEnd()
  for (const [kind, lead, heading, end] of LEADS) {
    const match = lead.exec(whole)
    if (!match) continue
    const start = heading ? whole.indexOf(heading) : -1
    if (!whole.endsWith(end) || (heading && start < 0)) return null
    const about: string[] = []
    let inLog = false
    for (const line of start < 0 ? [] : whole.slice(start + heading.length, whole.length - end.length).split('\n')) {
      if (line === '```') inLog = !inLog
      // The list ends at the first empty line outside a log.
      else if (!inLog && !line) break
      else if (!inLog && line.startsWith('- ') && !line.startsWith('- (')) about.push(kind === 'checks' ? line.slice(2).replace(/: https?:\/\/\S+$/, '') : line.slice(2).replace(/:$/, ''))
    }
    return { kind, number: Number(match[1]), about }
  }
  return null
}
