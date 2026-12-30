// A phone's commit of what a session's folder has changed: all of it, as one commit, with words the
// person wrote. It is committed only if what the folder has now is what the phone was shown (the
// same stamp), when it is all listed, and when no file is one a phone is never shown (a secret).
// Pushing and pull requests stay on the computer.

import { mobileChanges, phonePathHidden, type MobileCommitWhy } from '@oyakata/core'
import { branchChanges, repoOf } from './changes'
import { commitStamp } from './phoneStamp'
import { commitEverything, snapshot } from './changePublish'

/** Said in place of a commit: the question of trust is put and answered on the computer. */
const TRUST_ON_COMPUTER = 'This folder is not trusted yet. On your computer, open Changes for this folder, press Commit or Push, and answer the question there.'

/** The last commit made from a phone in each repository: of which stamp, and where it left the branch. */
const made = new Map<string, { stamp: string; oid: string }>()

/** The stamp of the commit a phone made, while it is the folder's newest: a phone that lost the answer learns that it was made. */
export async function phoneCommitted(folder: string | undefined): Promise<string | undefined> {
  const repo = folder && made.size ? await repoOf(folder) : null
  const last = repo && made.get(repo.gitDir)
  return last && (await snapshot(repo))?.head.oid === last.oid ? last.stamp : undefined
}

export type PhoneCommitResult = { ok: true } | { ok: false; why: MobileCommitWhy; error?: string }

export async function phoneCommit(folder: string | undefined, stamp: string, message: string): Promise<PhoneCommitResult> {
  const changes = mobileChanges(await branchChanges(folder))
  if (changes.unread && changes.untrusted) return { ok: false, why: 'git', error: TRUST_ON_COMPUTER }
  if (changes.unread) return { ok: false, why: 'git', error: 'The changes could not be read from the computer.' }
  // What changed inside a submodule is committed there, not here.
  const taken = changes.uncommitted.filter((f) => !f.insideOnly)
  if (!taken.length) return { ok: false, why: 'none' }
  // More files than are listed cannot be looked at all: the person commits those on the computer.
  if (changes.more || changes.unlisted.uncommitted) return { ok: false, why: 'many' }
  const repo = folder ? await repoOf(folder) : null
  if (!repo || (await commitStamp(repo.top, changes.uncommitted, false)) !== stamp) return { ok: false, why: 'changed' }
  if (changes.uncommitted.some((f) => phonePathHidden(f.path) || (f.oldPath && phonePathHidden(f.oldPath)))) return { ok: false, why: 'secret' }
  const paths = [...new Set(taken.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])))]
  // The phone shows no way to stop a commit: its hooks have the two minutes of other writes.
  const done = await commitEverything(folder, message, paths, 120_000)
  if (!done.ok) return { ok: false, why: 'git', error: done.trust ? TRUST_ON_COMPUTER : done.error }
  const oid = (await snapshot(repo))?.head.oid
  if (oid) made.set(repo.gitDir, { stamp, oid })
  return { ok: true }
}
