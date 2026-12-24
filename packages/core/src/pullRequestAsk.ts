// What the app writes to an agent about its session's pull request (its failing checks, new review
// comments, a conflict with the base branch), read back, so the chat can say in a line what was asked
// instead of showing a long message as if the person had typed it.

export interface PullRequestAsk {
  kind: 'checks' | 'review' | 'conflicts'
  number: number
  /** What it is about, one a line: the failing checks, or where each comment is. */
  about: string[]
}

const LEADS: readonly [PullRequestAsk['kind'], RegExp, string][] = [
  ['checks', /^Look into the failing checks of pull request #(\d+)[^\n]*, and fix only the failures this branch caused\.\n/, 'Failing checks:'],
  ['review', /^New review comments came in on pull request #(\d+)[^\n]*\. Look at each and answer it\.\n/, 'Review comments:'],
  ['conflicts', /^Pull request #(\d+)[^\n]*, conflicts with its base branch[^\n]*\. Resolve the conflicts\.\n/, ''],
]

/**
 * The reverse of fixChecksMessage, reviewCommentsMessage and conflictsMessage. Null for anything else,
 * so a person's own words are never taken for one. The wording has not changed since the first of them,
 * so a conversation written before the chat showed them this way is read the same.
 */
export function parsePullRequestAsk(text: string): PullRequestAsk | null {
  for (const [kind, lead, heading] of LEADS) {
    const match = lead.exec(text)
    if (!match) continue
    const start = heading ? text.indexOf(`\n${heading}\n`) : -1
    if (heading && start < 0) return null
    const about: string[] = []
    let inLog = false
    for (const line of start < 0 ? [] : text.slice(start + heading.length + 2).split('\n')) {
      if (line === '```') inLog = !inLog
      // The list ends at the first empty line outside a log.
      else if (!inLog && !line) break
      else if (!inLog && line.startsWith('- ') && !line.startsWith('- (')) about.push(kind === 'checks' ? line.slice(2).replace(/: https?:\/\/\S+$/, '') : line.slice(2).replace(/:$/, ''))
    }
    return { kind, number: Number(match[1]), about }
  }
  return null
}
