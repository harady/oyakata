// A phone's commit of what a session's folder has changed: all of it, as one commit, with words the
// person wrote. It is committed only if what the folder has now is what the phone was shown (the
// same stamp), when it is all listed, and when no file is one a phone is never shown (a secret).
// Pushing and pull requests stay on the computer.

import { mobileChanges, phonePathHidden, type MobileCommitWhy } from '@oyakata/core'
import { branchChanges, repoOf } from './changes'
import { TRUST_FIRST } from './folderTrust'
import { commitStamp } from './phoneStamp'
import { commitEverything } from './changePublish'

export type PhoneCommitResult = { ok: true } | { ok: false; why: MobileCommitWhy; error?: string }

export async function phoneCommit(folder: string | undefined, stamp: string, message: string): Promise<PhoneCommitResult> {
  const changes = mobileChanges(await branchChanges(folder))
  if (changes.unread && changes.untrusted) return { ok: false, why: 'git', error: TRUST_FIRST }
  if (changes.unread) return { ok: false, why: 'git', error: 'The changes could not be read from the computer.' }
  if (!changes.uncommitted.length) return { ok: false, why: 'none' }
  // More files than are listed cannot be looked at all: the person commits those on the computer.
  if (changes.more || changes.unlisted.uncommitted) return { ok: false, why: 'many' }
  const repo = folder ? await repoOf(folder) : null
  if (!repo || (await commitStamp(repo.top, changes.uncommitted, false)) !== stamp) return { ok: false, why: 'changed' }
  if (changes.uncommitted.some((f) => phonePathHidden(f.path) || (f.oldPath && phonePathHidden(f.oldPath)))) return { ok: false, why: 'secret' }
  const paths = [...new Set(changes.uncommitted.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])))]
  // The phone shows no way to stop a commit: its hooks have the two minutes of other writes.
  const done = await commitEverything(folder, message, paths, 120_000)
  return done.ok ? { ok: true } : { ok: false, why: 'git', error: done.error }
}
