// Merging and reviewing the pull request of a session's branch from the phone. It is read anew for the phone's
// screen, and again before it is merged; the merge goes the way the computer's own goes (see
// pullRequestMerge.ts), as the account the person was shown.

import { mobileChecks, mobileMerge, pullChangedSince, type MobileMerge, type MobilePullAsk, type MobilePullDone, type MobileReviewAsk } from '@oyakata/core'
import type { PullRequestReviewSent } from '../shared/api'
import { checkedOutBranch } from './changes'
import { autoMergePullRequest, mergePullRequest, pullRequestChanging, pullRequestMergeView } from './pullRequestMerge'
import { submitPullRequestReview } from './pullRequestReview'
import { heldPullRequest, pullRequestChecks, reviewResource } from './pullRequests'

export type PhonePullAnswer = { pull: MobileMerge } | { error: string }

const NOT_SHOWN = 'The pull request of this session is not the one shown any more. Refresh and look again.'

/** The pull request shown on the phone, while it is still that of the branch checked out in the session's folder. */
async function pullOf(folder: string | undefined, worktree: { root: string } | undefined, number: number) {
  const branch = worktree && (await checkedOutBranch(folder))
  const held = worktree && branch ? heldPullRequest(worktree.root, branch) : undefined
  // On github.com only, as on the computer.
  return held?.number === number && reviewResource(worktree!.root, number) ? { root: worktree!.root, branch: branch!, held } : null
}

async function readNow({ root, branch, held }: NonNullable<Awaited<ReturnType<typeof pullOf>>>, checks?: MobileMerge['checks'], settled = false): Promise<PhonePullAnswer> {
  const view = await pullRequestMergeView(root, branch, held.url, settled)
  if (!view.ok) return { error: view.error }
  const pull = mobileMerge(held, view.merge, view.login, checks)
  return pull ? { pull } : { error: 'The GitHub request failed.' }
}

export async function phonePull(folder: string | undefined, worktree: { root: string } | undefined, number: number): Promise<PhonePullAnswer> {
  const at = await pullOf(folder, worktree, number)
  if (!at) return { error: NOT_SHOWN }
  // One asked for before may be on its way yet, its answer lost to the phone.
  if (pullRequestChanging(at.root)) return { error: 'The pull request is being updated. Try again in a moment.' }
  const read = Object.values(await pullRequestChecks([{ root: at.root, number }]).catch(() => ({})))[0]
  const held = heldPullRequest(at.root, at.branch)?.read
  return readNow(at, !read ? 'unread' : read.length && held ? mobileChecks({ ...at.held, ...held }) : undefined)
}

export async function phonePullAct(folder: string | undefined, worktree: { root: string } | undefined, asked: MobilePullAsk): Promise<MobilePullDone> {
  const at = await pullOf(folder, worktree, asked.number)
  if (!at) return { ok: false, why: 'changed', error: NOT_SHOWN }
  const now = await readNow(at, undefined, asked.act === 'merge')
  if ('error' in now) return { ok: false, why: 'refused', error: now.error }
  // Asked for twice, the second finds it done.
  if (now.pull.merged) return { ok: true, merged: true }
  // Auto-merge is turned off whatever came since: new commits are a reason to.
  const { act, method, login } = asked
  const { head } = act === 'auto-off' ? now.pull : asked
  const changed = pullChangedSince(act === 'auto-off' ? { ...now.pull, act, login } : asked, now.pull)
  if (changed) return { ok: false, why: 'changed', error: changed }
  const done = act === 'merge' ? await mergePullRequest(at.root, at.branch, at.held.url, method, head, login)
    : await autoMergePullRequest(at.root, at.branch, at.held.url, act === 'auto-on' ? method : null, head, login)
  if (done.ok) return { ok: true, merged: done.pullRequest.state === 'merged' }
  return { ok: false, why: done.why === 'moved' ? 'changed' : done.why ?? 'refused', error: done.error }
}

export async function phoneReview(folder: string | undefined, worktree: { root: string } | undefined, { number, login, review, again }: MobileReviewAsk): Promise<PullRequestReviewSent> {
  const at = await pullOf(folder, worktree, number)
  return at ? submitPullRequestReview(at.root, number, at.held.url, login, review, { again: !!again }) : { ok: false, error: NOT_SHOWN }
}
