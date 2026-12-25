// A project's open pull requests in one list, opened from a session's menu: those waiting for
// the person's review, their own, or all, each with its checks and review, stacked ones under
// the one they go into. It is read when opened and when the person reads it again; picking one
// opens it inside the app.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { stackDepth, type ProjectPullRequest, type PullRequest } from '@oyakata/core'
import type { ProjectPullRequestsReply } from '../../shared/api'
import { dateLocale, t } from './i18n'
import { useReviewsSent } from './pullRequestReview'

type Scope = 'review' | 'mine' | 'all'

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'review', label: 'Review requested' },
  { id: 'mine', label: 'Mine' },
  { id: 'all', label: 'All open' },
]

const inScope = (scope: Scope, pr: ProjectPullRequest) => scope === 'all' || (scope === 'review' ? pr.reviewRequested : pr.mine)

const CHECKS_LABEL = { pass: 'Checks passed', fail: 'Checks failed', pending: 'Checks running' } as const

export function ProjectPullRequestsDialog({ folder, changed, onOpen, onClose }: {
  folder: string
  /** How many were changed over it (merged, say): it is read again. */
  changed: number
  /** Opens one inside the app; the list stays behind it. */
  onOpen: (root: string, pr: PullRequest, branch: string) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [scope, setScope] = useState<Scope | null>(null)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<ProjectPullRequestsReply>()
  const [reading, setReading] = useState(true)
  const live = useRef(true)
  const latest = useRef(0)
  const read = useCallback((again: boolean) => {
    // An earlier read still under way says less than this one.
    const mine = ++latest.current
    const last = () => live.current && mine === latest.current
    setReading(true)
    void window.oyakata.projectPullRequests(folder, again).then(
      (value) => { if (last()) setResult(value) },
      () => { if (last()) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    ).finally(() => { if (last()) setReading(false) })
  }, [folder])
  useEffect(() => {
    live.current = true
    read(false)
    return () => { live.current = false }
  }, [read])
  // One of them was reviewed or merged, over the list: it may no longer wait for the person, or be open.
  const changes = useReviewsSent() + changed
  const seen = useRef(changes)
  useEffect(() => {
    if (seen.current === changes) return
    seen.current = changes
    read(true)
  }, [changes, read])
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const pulls = result?.ok ? result.pulls : []
  // Until the person picks, it opens on those asking for their review, when there are any.
  const shown: Scope = scope ?? (pulls.some((p) => p.reviewRequested) ? 'review' : 'all')
  const term = query.trim().toLowerCase()
  const matching = pulls.filter((pr) => inScope(shown, pr) && (!term || `#${pr.number} ${pr.title} ${pr.author} ${pr.head}`.toLowerCase().includes(term)))
  return <dialog
    ref={dialog}
    className="modal pr-activity project-prs"
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}
  >
    <header className="modal-head">
      <h1 id={title}>{t('Pull requests')}</h1>
      <button type="button" className="mini" disabled={reading} onClick={() => read(true)}>{t('Refresh')}</button>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close} autoFocus>×</button>
    </header>
    {result?.ok ? <section className="pr-activity-section">
      <div className="github-issue-filters">
        <div className="project-prs-scopes" role="group" aria-label={t('Which pull requests')}>
          {SCOPES.map((s) => <button key={s.id} type="button" className="mini" aria-pressed={shown === s.id} onClick={() => setScope(s.id)}>
            {t(s.label)} <span className="project-prs-count">{pulls.filter((pr) => inScope(s.id, pr)).length}</span>
          </button>)}
        </div>
        <input aria-label={t('Find pull requests')} placeholder={t('Find pull requests')} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
      </div>
      {matching.length ? <ul>
        {matching.map((pr) => {
          // Indented under the one it goes into, while that one is in the list as well.
          const depth = matching.some((p) => p.number === pr.stackedOn) ? Math.min(stackDepth(matching, pr), 4) : 0
          return <li key={pr.number} style={depth ? { paddingInlineStart: `${depth * 16}px` } : undefined}>
            <header>
              <button type="button" className="mini" onClick={() => onOpen(result.root, { number: pr.number, state: pr.draft ? 'draft' : 'open', url: pr.url, title: pr.title, ...(pr.review ? { review: pr.review } : {}) }, pr.head)}>
                #{pr.number} {pr.title}
              </button>
              {pr.checks && <span className={`s-checks checks-${pr.checks}`} role="img" aria-label={t(CHECKS_LABEL[pr.checks])} title={t(CHECKS_LABEL[pr.checks])}>
                {pr.checks === 'pass' ? '✓' : pr.checks === 'fail' ? '✕' : '●'}
              </span>}
            </header>
            <p className="hint project-prs-meta">
              {[
                ...(pr.draft ? [t('Draft')] : []),
                ...(pr.review ? [t(pr.review === 'approved' ? 'Approved' : 'Changes requested')] : []),
                ...(pr.reviewRequested ? [t('Review requested')] : []),
                ...(pr.stackedOn ? [t('On #{number}', { number: String(pr.stackedOn) })] : []),
                pr.author,
                pr.head,
              ].filter(Boolean).join(' · ')}
              {pr.updatedAt && <> · <time dateTime={pr.updatedAt}>{new Date(pr.updatedAt).toLocaleString(dateLocale())}</time></>}
            </p>
          </li>
        })}
      </ul> : <p className="hint" role="status">{t(pulls.length ? 'No matching pull requests.' : 'No open pull requests.')}</p>}
    </section> : <p className="hint" role="status">{t(result && !result.ok ? result.error : 'Loading…')}</p>}
  </dialog>
}
