// What a phone reads of a session's changes (see mobileChanges.ts in @oyakata/core): read from git
// as the Changes panel on the computer reads them, so what that does not read (ignored files,
// anything outside the session's folder) a phone does not get either. Nothing is changed from a phone.

import { mobileChanges, mobileFileDiff, type MobileChanges, type MobileFileAsk, type MobileFileDiff } from '@oyakata/core'
import { branchChanges, changeDiff } from './changes'

export type PhoneChangesAnswer = { changes: MobileChanges } | { diff: MobileFileDiff | null }

/** The changes of a session's folder, or with `file` the diff of that one; a null diff cannot be shown line by line. */
export async function phoneChanges(folder: string | undefined, file?: MobileFileAsk): Promise<PhoneChangesAnswer> {
  if (!file) return { changes: mobileChanges(await branchChanges(folder)) }
  const patch = await changeDiff(folder, file.group, file.path, file.oldPath)
  return { diff: patch && mobileFileDiff(patch) }
}
