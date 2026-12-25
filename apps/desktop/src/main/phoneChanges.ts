// What a phone reads of a session's changes (see mobileChanges.ts in @oyakata/core): read from git
// as the Changes panel on the computer reads them, so what that does not read (ignored files,
// anything outside the session's folder) a phone does not get either, nor the lines of a file that
// Files keeps from it (see mobileFiles.ts there). Nothing in the folder is changed here; words the
// person writes on the pull request go the way the computer's own go (see pullRequests.ts).

import { mobileActivity, mobileChanges, mobileChecks, mobileFileDiff, phonePathHidden, type MobileActivity, type MobileChanges, type MobileChecks, type MobileComment, type MobileFileAsk, type MobileFileDiff, type MobilePull } from '@oyakata/core'
import { branchChanges, changeDiff, checkedOutBranch, repoOf } from './changes'
import { phoneCommitted } from './phoneCommit'
import { phoneUnsent } from './phonePush'
import { commitStamp } from './phoneStamp'
import { heldPullRequest, listPullRequestReviewComments, pullRequestActivity, pullRequestReviewActor, resolvedThreads, readPullRequestAnew, reviewResource, writePullRequestReviewComment, type TiedPullRequest } from './pullRequests'

/** The phone waits no longer than this for GitHub. */
const ANEW_MOST_MS = 8_000

/** `unsent`: how many commits are not on origin; `noOrigin`: there is no address to push them to. `canMake`: the branch is on origin and has no pull request, so one can be made. `committed`: see phoneCommitted. */
export type PhoneChangesAnswer = { changes: MobileChanges; pull?: MobilePull; checks?: MobileChecks; unsent?: number; noOrigin?: true; canMake?: true; committed?: string } | { diff: MobileFileDiff | null }

/** The description, comments and reviews of the pull request of the branch checked out in a session's folder; null when there is none or it cannot be read. */
export async function phoneActivity(folder: string | undefined, worktree?: { root: string }): Promise<MobileActivity | null> {
  const branch = worktree && (await checkedOutBranch(folder))
  const held = worktree && branch ? heldPullRequest(worktree.root, branch) : undefined
  if (!worktree || !held) return null
  const { root } = worktree
  // Comments on lines, and writing, are for github.com only, as on the computer.
  const more = reviewResource(root, held.number)
  const [read, lines, actor] = await Promise.all([
    pullRequestActivity(root, held.number),
    more ? listPullRequestReviewComments(root, held.number).then(async (read) =>
      read.ok && read.comments.length ? { ...read, resolved: await resolvedThreads(root, held.number) } : read) : undefined,
    more ? pullRequestReviewActor(root, held.number) : undefined,
  ])
  return read.ok ? mobileActivity(held, read.activity, lines, actor) : null
}

export type PhoneCommentResult = { ok: true } | { ok: false; error: string }

/** Posts what the person wrote on their phone, while the folder's pull request is still the one they were shown. */
export async function phoneComment(folder: string | undefined, worktree: { root: string } | undefined, asked: MobileComment): Promise<PhoneCommentResult> {
  const branch = worktree && (await checkedOutBranch(folder))
  const held = worktree && branch ? heldPullRequest(worktree.root, branch) : undefined
  const target = held?.number === asked.number ? reviewResource(worktree!.root, asked.number) : null
  if (!target) return { ok: false, error: 'The pull request of this session is not the one shown any more. Refresh and look again.' }
  const { login, body, above, replyTo } = asked
  return writePullRequestReviewComment(target.root, asked.number, { login, body, above, url: target.url, ...(replyTo ? { kind: 'reply', id: replyTo } : { kind: 'comment' }) })
}

/** The changes of a session's folder, or with `file` the diff of that one; a null diff cannot be shown line by line. `canMakePull`: see phoneCanMakePull. `anew`: its pull request is read of GitHub first; the pull requests tied by hand (see tiedPullRequests). */
export async function phoneChanges(folder: string | undefined, file?: MobileFileAsk, worktree?: { root: string }, canMakePull?: (branch: string | undefined) => Promise<boolean>, anew?: TiedPullRequest[]): Promise<PhoneChangesAnswer> {
  if (!file) {
    const now = anew && worktree && (await checkedOutBranch(folder))
    if (now) {
      // GitHub may be slow: then what was read before is told.
      let late: NodeJS.Timeout | undefined
      await Promise.race([readPullRequestAnew(worktree.root, now, anew), new Promise((done) => (late = setTimeout(done, ANEW_MOST_MS)))])
      clearTimeout(late)
    }
    const changes = mobileChanges(await branchChanges(folder))
    const repo = folder && changes.uncommitted.length ? await repoOf(folder) : null
    if (repo) changes.stamp = await commitStamp(repo.top, changes.uncommitted, !!changes.more)
    const committed = await phoneCommitted(folder)
    const toPush = { ...(changes.unread || changes.untrusted ? {} : await phoneUnsent(folder)), ...(committed ? { committed } : {}) }
    // Of the branch checked out now, which may no longer be the one the worktree was made with.
    const branch = worktree && (await checkedOutBranch(folder))
    const held = worktree && branch ? heldPullRequest(worktree.root, branch) : undefined
    if (!held) return { changes, ...toPush, ...('unsent' in toPush && toPush.unsent === 0 && !changes.uncommitted.length && (await canMakePull?.(branch || undefined)) ? { canMake: true } : {}) }
    const { number, url, title, state, read } = held
    return { changes, ...toPush, pull: { number, url, ...(title ? { title: title.slice(0, 300) } : {}), state }, ...(read ? { checks: mobileChecks({ number, url, ...read }) } : {}) }
  }
  if (phonePathHidden(file.path) || (file.oldPath && phonePathHidden(file.oldPath))) return { diff: null }
  const patch = await changeDiff(folder, file.group, file.path, file.oldPath)
  return { diff: patch && mobileFileDiff(patch) }
}
