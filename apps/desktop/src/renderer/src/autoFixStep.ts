import { AUTO_FIX_LIMIT, commentsToAnswer, failureKey, reviewCommentsMessage, type AutoFixComment, type PullRequest, type PullRequestCheck } from '@oyakata/core'

/** What auto-fix remembers of one pull request while it is on: what was answered, and how many times. */
export interface AutoFixMemory {
  sent: number
  failures: Set<string>
  /** The review comments there already were (or were answered); null until first read. */
  seen: Set<number> | null
  actor?: string
}

/** What one look at a pull request needs from outside: what the app can read of it, and sending to the agent. */
export interface AutoFixLook {
  pr: PullRequest
  checks: readonly PullRequestCheck[] | undefined
  /** The agent waits (not working, not asking something). */
  idle: () => boolean
  fixChecksText: () => Promise<{ ok: boolean; text?: string } | null>
  reviewComments: () => Promise<{ ok: true; comments: AutoFixComment[] } | { ok: false } | null>
  reviewActor: () => Promise<{ ok: boolean; login?: string } | null>
  send: (text: string) => Promise<boolean>
}

/**
 * One look at a pull request: its failing checks (once each) and then its new review comments are put
 * to the agent. The comments already there are taken as seen at the first look, before anything is
 * sent, so a check failing when auto-fix is turned on does not make the first look's comments
 * count as new at the next one.
 */
export async function lookAtPullRequest(mem: AutoFixMemory, look: AutoFixLook): Promise<void> {
  if (mem.sent >= AUTO_FIX_LIMIT) return
  let read = null as Awaited<ReturnType<AutoFixLook['reviewComments']>>
  let first = false
  if (!mem.seen) {
    read = await look.reviewComments().catch(() => null)
    if (read?.ok) {
      mem.seen = new Set(read.comments.map((c) => c.id))
      first = true
    }
  }
  const failed = failureKey(look.checks)
  if (failed && !mem.failures.has(failed) && look.idle()) {
    const made = await look.fixChecksText().catch(() => null)
    if (made?.ok && made.text && look.idle() && await look.send(made.text).catch(() => false)) {
      mem.failures.add(failed)
      mem.sent++
      return
    }
  }
  if (first) return
  if (!mem.seen) return
  read = await look.reviewComments().catch(() => null)
  if (!read?.ok) return
  if (mem.actor === undefined) {
    const who = await look.reviewActor().catch(() => null)
    if (!who?.ok || who.login === undefined) return
    mem.actor = who.login
  }
  const fresh = commentsToAnswer(read.comments, mem.seen, mem.actor)
  if (fresh.length && look.idle() && await look.send(reviewCommentsMessage(look.pr, fresh)).catch(() => false)) mem.sent++
  else if (fresh.length) return
  for (const c of read.comments) mem.seen.add(c.id)
}
