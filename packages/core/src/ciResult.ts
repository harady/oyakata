// What the chat says about a run of CI checks, and for how long (see ciResults.ts in the app).

import { ciResultAfter, failingChecks, type PullRequestCheck } from './pullRequestChecks.ts'

export interface CiResult {
  number: number
  url: string
  passed: boolean
  /** The checks that failed (none when it passed). */
  failed: string[]
}

/** The checks last looked at for a session, and which pull request's they were. */
export interface CiSeen {
  url: string
  checks: readonly PullRequestCheck[]
}

/**
 * One look at a session's pull request and its checks: what to remember, and the line to keep (the one there was,
 * a new one, or none). A pull request changed or taken away takes its line and what was seen of it with it, even
 * before the new one's checks are read, and what is first seen of one is not told. A run starting takes the line too.
 */
export function watchCi(
  seen: CiSeen | undefined,
  line: CiResult | undefined,
  pr: { number: number; url: string } | undefined,
  checks: readonly PullRequestCheck[] | undefined,
): { seen: CiSeen | undefined; line: CiResult | undefined } {
  if (!pr) return { seen: undefined, line: undefined }
  const kept = line?.url === pr.url ? line : undefined
  const before = seen?.url === pr.url ? seen : undefined
  if (!checks) return { seen: before, line: kept }
  const next = { url: pr.url, checks }
  const result = ciResultAfter(before?.checks, checks)
  if (result) return { seen: next, line: { number: pr.number, url: pr.url, passed: result === 'pass', failed: failingChecks(checks).map((c) => c.name) } }
  return { seen: next, line: checks.some((c) => c.state === 'pending') ? undefined : kept }
}

/** Where a conversation stood when the line was first shown: the conversation and its last item. */
export interface CiAnchor {
  conversation: string
  item: string
}

/**
 * Whether the person has written since `anchor`. Judged only by what follows that item, so reading an earlier part
 * of the conversation, or more of it from before, is not writing; another conversation (cleared) counts as moved on.
 */
export function wroteSince(items: readonly { id: string; kind: string }[], anchor: CiAnchor, conversation: string): boolean {
  if (anchor.conversation !== conversation) return true
  const at = anchor.item ? items.findIndex((i) => i.id === anchor.item) : -1
  if (anchor.item && at < 0) return false
  return items.slice(at + 1).some((i) => i.kind === 'user')
}
