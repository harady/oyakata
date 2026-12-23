import { t } from './i18n'

const REVIEW_STATE: Readonly<Record<string, string>> = {
  APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', COMMENTED: 'Commented', DISMISSED: 'Dismissed', PENDING: 'Pending',
}

/** What a review came to, in words; none for a state GitHub added since. */
export const reviewStateText = (state: string): string | undefined => (Object.hasOwn(REVIEW_STATE, state) ? t(REVIEW_STATE[state]!) : undefined)
