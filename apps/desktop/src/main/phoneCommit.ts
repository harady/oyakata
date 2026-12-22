// A phone's commit of what a session's folder has changed: all of it, as one commit, with words the
// person wrote. It is committed only if what the folder has now is what the phone was shown (the
// same stamp), when it is all listed, and when no file is one a phone is never shown (a secret).
// Pushing and pull requests stay on the computer.

import { mobileChanges, phonePathHidden, uncommittedStamp, type MobileCommitWhy } from '@oyakata/core'
import { branchChanges } from './changes'
import { commitEverything } from './changePublish'

export type PhoneCommitResult = { ok: true } | { ok: false; why: MobileCommitWhy; error?: string }

export async function phoneCommit(folder: string | undefined, stamp: string, message: string): Promise<PhoneCommitResult> {
  const changes = mobileChanges(await branchChanges(folder))
  if (!changes.uncommitted.length) return { ok: false, why: 'none' }
  // More files than are listed cannot be looked at all: the person commits those on the computer.
  if (changes.more || changes.unlisted.uncommitted) return { ok: false, why: 'many' }
  if (uncommittedStamp(changes) !== stamp) return { ok: false, why: 'changed' }
  if (changes.uncommitted.some((f) => phonePathHidden(f.path) || (f.oldPath && phonePathHidden(f.oldPath)))) return { ok: false, why: 'secret' }
  const done = await commitEverything(folder, message)
  return done.ok ? { ok: true } : { ok: false, why: 'git', error: done.error }
}
