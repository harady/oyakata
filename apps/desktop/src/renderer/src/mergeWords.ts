// How a pull request can be merged, and what keeps it from it, in words: for the merge dialog and the phone's page.

import type { MergeBlocker, MergeMethod } from '@oyakata/core'

export const METHOD_LABEL: Record<MergeMethod, string> = { squash: 'Squash and merge', merge: 'Create a merge commit', rebase: 'Rebase and merge' }
export const BLOCKER_TEXT: Record<MergeBlocker, string> = {
  closed: 'It is closed or merged already.',
  draft: 'It is a draft: mark it ready for review on GitHub first.',
  conflicts: 'It has conflicts with its base branch. Resolve them first.',
  blocked: 'GitHub is not letting it merge yet: required reviews or checks are missing.',
  checking: 'GitHub is still working out whether it can merge. Try again in a moment.',
}
