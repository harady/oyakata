// What a phone reads of a session's changes (see mobileChanges.ts in @oyakata/core): read from git
// as the Changes panel on the computer reads them, so what that does not read (ignored files,
// anything outside the session's folder) a phone does not get either, nor the lines of a file that
// Files keeps from it (see mobileFiles.ts there). Nothing is changed from a phone.

import { mobileActivity, mobileChanges, mobileChecks, mobileFileDiff, phonePathHidden, type MobileActivity, type MobileChanges, type MobileChecks, type MobileFileAsk, type MobileFileDiff } from '@oyakata/core'
import { branchChanges, changeDiff, checkedOutBranch, repoOf } from './changes'
import { commitStamp } from './phoneStamp'
import { heldChecks, pullRequestActivity } from './pullRequests'

export type PhoneChangesAnswer = { changes: MobileChanges; checks?: MobileChecks } | { diff: MobileFileDiff | null }

/** The description, comments and reviews of the pull request of the branch checked out in a session's folder; null when there is none or it cannot be read. */
export async function phoneActivity(folder: string | undefined, worktree?: { root: string }): Promise<MobileActivity | null> {
  const branch = worktree && (await checkedOutBranch(folder))
  const held = worktree && branch ? heldChecks(worktree.root, branch) : undefined
  if (!worktree || !held) return null
  const read = await pullRequestActivity(worktree.root, held.number)
  return read.ok ? mobileActivity(held, read.activity) : null
}

/** The changes of a session's folder, or with `file` the diff of that one; a null diff cannot be shown line by line. */
export async function phoneChanges(folder: string | undefined, file?: MobileFileAsk, worktree?: { root: string }): Promise<PhoneChangesAnswer> {
  if (!file) {
    const changes = mobileChanges(await branchChanges(folder))
    const repo = folder && changes.uncommitted.length ? await repoOf(folder) : null
    if (repo) changes.stamp = await commitStamp(repo.top, changes.uncommitted, !!changes.more)
    // Of the branch checked out now, which may no longer be the one the worktree was made with.
    const branch = worktree && (await checkedOutBranch(folder))
    const held = worktree && branch ? heldChecks(worktree.root, branch) : undefined
    return { changes, ...(held ? { checks: mobileChecks(held) } : {}) }
  }
  if (phonePathHidden(file.path) || (file.oldPath && phonePathHidden(file.oldPath))) return { diff: null }
  const patch = await changeDiff(folder, file.group, file.path, file.oldPath)
  return { diff: patch && mobileFileDiff(patch) }
}
