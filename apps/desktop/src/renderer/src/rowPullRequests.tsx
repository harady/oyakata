// The pull requests of a session that is linked to some by address (`oyakata pr link`), in its row: in
// the width one takes, since a row has little of it and the session's name comes first.

import { pullRequestName, worstChecked, type PullRequest, type PullRequestCheck } from '@oyakata/core'
import { PullRequestBadge, PullRequestIcon, togetherState } from './badges'
import { PULL_REQUEST_STATE_LABEL } from './reviewState'
import { ChecksMark, checksSummary } from './checks'
import { inOneLine, t } from './i18n'

export interface RowPullRequest {
  /** Its repository's folder, for one of the session's own branch. */
  root?: string
  pr: PullRequest
  checks: readonly PullRequestCheck[] | undefined
  /** Auto-fix is on for it. */
  autoFix?: boolean
  /** Asks the session's agent to fix its failing checks; only for one of the session's own branch. */
  onFix?: () => Promise<string | null>
}

/** One as it is always shown; several by how many, with the mark of the one whose checks stand worst. */
export function RowPullRequests({ of }: { of: readonly RowPullRequest[] }) {
  const state = togetherState(of.map((o) => o.pr.state))
  if (!state) return null
  const marked = worstChecked(of)
  const lines = of.map(({ pr, checks }) => `${pullRequestName(pr.url)}: ${inOneLine([t(PULL_REQUEST_STATE_LABEL[pr.state]), ...(checks?.length ? [checksSummary(checks)] : [])])}`)
  return (
    <>
      {of.length === 1 ? <PullRequestBadge pr={of[0]!.pr} autoFix={of[0]!.autoFix} /> : (
        <span className={`s-pr pr-${state}`} title={lines.join('\n')} aria-label={[t('{count} pull requests', { count: of.length }), ...lines].join('. ')}>
          <PullRequestIcon merged={state === 'merged'} />
          {/* Never a bare number: that is how one is named. */}
          ×{of.length}
        </span>
      )}
      {marked && <ChecksMark key={marked.pr.url} root={marked.root} pr={marked.pr} checks={marked.checks} onFix={marked.onFix} />}
    </>
  )
}
