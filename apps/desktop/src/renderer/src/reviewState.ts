// How a pull request and a review of it stand, in words: for the app's window and the phone's page.

import type { PullRequest, ReviewVerdict } from '@oyakata/core'
import { t } from './i18n'

export const PULL_REQUEST_STATE_LABEL: Record<PullRequest['state'], string> = { open: 'Open for review', draft: 'Draft', merged: 'Merged', closed: 'Closed' }

const REVIEW_STATE: Readonly<Record<string, string>> = {
  APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', COMMENTED: 'Commented', DISMISSED: 'Dismissed', PENDING: 'Pending',
}

/** What a review came to, in words; none for a state GitHub added since. */
export const reviewStateText = (state: string): string | undefined => (Object.hasOwn(REVIEW_STATE, state) ? t(REVIEW_STATE[state]!) : undefined)

export const VERDICT_LABEL: Record<ReviewVerdict, string> = { comment: 'Comment', approve: 'Approve', 'request-changes': 'Request changes' }
