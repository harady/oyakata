// A session's pull request's checks (CI), beside its number in the sidebar: a mark (passed,
// failing, running) that opens their list, with a way to ask the session's agent to fix the
// failing ones. Asking only puts the message in the session's box: the person reads it and sends it.

import { useEffect, useId, useRef, useState } from 'react'
import { actionsJobOf, checksMark, failingChecks, type CheckState, type PullRequest, type PullRequestActivityRow, type PullRequestCheck } from '@oyakata/core'
import { GITHUB_REACTIONS, type PullRequestReviewComment } from '../../shared/api'
import { t } from './i18n'
import { useInWindow, useMenuDismiss } from './popup'
import { PullRequestCommits, PullRequestFiles, useParts } from './pullRequestParts'
import { ReviewForm, useReviewDraft } from './pullRequestReview'

const STATE_LABEL: Record<CheckState, string> = { pass: 'Passed', fail: 'Failed', pending: 'Running', skipped: 'Skipped', cancelled: 'Cancelled' }
const STATE_ICON: Record<CheckState, string> = { pass: '✓', fail: '✕', pending: '●', skipped: '–', cancelled: '✕' }

const REVIEW_STATE = new Map([
  ['APPROVED', 'Approved'], ['CHANGES_REQUESTED', 'Changes requested'], ['COMMENTED', 'Commented'],
  ['DISMISSED', 'Dismissed'], ['PENDING', 'Pending'],
])

function ActivityRows(props: { title: string; empty: string; rows: readonly PullRequestActivityRow[] }) {
  return <section className="pr-activity-section" aria-label={props.title}>
    <h2>{props.title}</h2>
    {props.rows.length === 0 ? <p className="hint">{props.empty}</p> : <ul>
      {props.rows.map((row, i) => <li key={i}>
        <header><b>{row.author || t('Unknown author')}</b>
          {REVIEW_STATE.has(row.state) && <span>{t(REVIEW_STATE.get(row.state)!)}</span>}
          {row.at && <time dateTime={row.at}>{new Date(row.at).toLocaleString()}</time>}
        </header>
        {row.body && <p>{row.body}</p>}
      </li>)}
    </ul>}
  </section>
}

function InlineReviewComments({ root, number, url }: { root: string; number: number; url: string }) {
  const [load, setLoad] = useState(0)
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.listPullRequestReviewComments>>>()
  const [action, setAction] = useState<{ comment: PullRequestReviewComment; kind: 'reply' | 'reaction'; above: number }>()
  const [actor, setActor] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestReviewActor>>>()
  const [body, setBody] = useState('')
  const [reaction, setReaction] = useState<ReviewCommentReaction>('+1')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [posted, setPosted] = useState('')
  useEffect(() => {
    if (!load) return
    let live = true
    void window.oyakata.listPullRequestReviewComments(root, number).then(
      (result) => { if (live) setResult(result) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [load, root, number])
  useEffect(() => {
    if (!action) return
    let live = true
    void window.oyakata.pullRequestReviewActor(root, number).then(
      (result) => { if (live) setActor(result) },
      () => { if (live) setActor({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [action, root, number])
  const start = (comment: PullRequestReviewComment, kind: 'reply' | 'reaction') => {
    setActor(undefined)
    setBody('')
    setReaction('+1')
    setError('')
    setPosted('')
    setAction({ comment, kind, above: result?.ok ? Math.max(0, ...result.comments.map((c) => c.id)) : 0 })
  }
  const send = async () => {
    if (!action || !actor?.ok || sending) return
    setSending(true)
    setError('')
    const target = { url, login: actor.login, id: action.comment.id }
    try {
      const result = await window.oyakata.writePullRequestReviewComment(root, number, action.kind === 'reply'
        ? { ...target, kind: 'reply', body, above: action.above }
        : { ...target, kind: 'reaction', reaction })
      if (!result.ok) {
        setError(result.error)
      } else {
        setPosted(action.kind === 'reply' ? 'Reply sent.' : 'Reaction added.')
        setAction(undefined)
        setLoad((count) => count + 1)
      }
    } catch {
      setError('The GitHub request failed.')
    } finally {
      setSending(false)
    }
  }
  return <section className="pr-activity-section" aria-label={t('Inline review comments')}>
    <h2>{t('Inline review comments')}</h2>
    {!load ? <button type="button" className="mini" onClick={() => setLoad(1)}>{t('Load inline review comments')}</button>
      : !result ? <p className="hint" role="status">{t('Loading…')}</p>
      : !result.ok ? <div>
        <p className="hint" role="status">{t(result.error)}</p>
        <button type="button" className="mini" onClick={() => { setResult(undefined); setLoad((count) => count + 1) }}>{t('Try again')}</button>
      </div>
      : result.comments.length === 0 ? <p className="hint">{t('No inline review comments yet.')}</p> : <ul>
        {result.comments.map((comment) => <li key={comment.id}>
          <header><b>{comment.author || t('Unknown author')}</b>
            <span className="review-comment-path">{comment.path}{comment.line ? ':' + comment.line : ''}</span>
            {comment.replyTo !== undefined && <span>{t('Thread reply')}</span>}
            {comment.reactions > 0 && <span>{t('{n} reactions', { n: comment.reactions })}</span>}
          </header>
          <p>{comment.body}</p>
          <div className="review-comment-actions">
            {comment.replyTo === undefined && <button type="button" className="mini" disabled={sending}
              onClick={() => start(comment, 'reply')}>{t('Reply…')}</button>}
            <button type="button" className="mini" disabled={sending}
              onClick={() => start(comment, 'reaction')}>{t('Add reaction…')}</button>
          </div>
          {action?.comment.id === comment.id && <div className="review-comment-form">
            <p role="status">{actor?.ok ? t('This will be posted to GitHub as @{login} using gh.', { login: actor.login })
              : t(actor?.error ?? 'Reading the GitHub account…')}</p>
            {action.kind === 'reply' ? <textarea aria-label={t('Reply')} rows={3}
              maxLength={8000} value={body} disabled={sending} onChange={(event) => setBody(event.currentTarget.value)} />
              : <select aria-label={t('Reaction')} value={reaction} disabled={sending}
                onChange={(event) => setReaction(event.currentTarget.value as ReviewCommentReaction)}>
                {GITHUB_REACTIONS.map((name) => <option key={name} value={name}>{t(REACTION_LABEL[name])}</option>)}
              </select>}
            {error && <p role="alert">{t(error)}</p>}
            <div className="review-comment-actions">
              <button type="button" className="primary" disabled={!actor?.ok || sending || (action.kind === 'reply' && !body.trim())}
                onClick={() => void send()}>{t(action.kind === 'reply' ? 'Send reply' : 'Add reaction')}</button>
              <button type="button" className="mini" disabled={sending} onClick={() => setAction(undefined)}>{t('Cancel')}</button>
            </div>
          </div>}
        </li>)}
      </ul>}
    {posted && <p role="status">{t(posted)}</p>}
  </section>
}

type ReviewCommentReaction = typeof GITHUB_REACTIONS[number]
const REACTION_LABEL: Record<ReviewCommentReaction, string> = {
  '+1': '👍 Thumbs up', '-1': '👎 Thumbs down', laugh: '😄 Laugh', confused: '😕 Confused',
  heart: '❤️ Heart', hooray: '🎉 Hooray', rocket: '🚀 Rocket', eyes: '👀 Eyes',
}

type PullRequestTab = 'conversation' | 'commits' | 'checks' | 'files'
const PULL_REQUEST_TABS: readonly { id: PullRequestTab; label: string }[] = [
  { id: 'conversation', label: 'Conversation' }, { id: 'commits', label: 'Commits' },
  { id: 'checks', label: 'Checks' }, { id: 'files', label: 'Files changed' },
]

/** The reviews and comments of a pull request, and its comments on lines: its Conversation tab. */
function PullRequestConversation({ root, pr }: { root: string; pr: PullRequest }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestActivity>>>()
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestActivity(root, pr.number).then(
      (result) => { if (live) setResult(result) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, pr.number])
  return <>
    {result?.ok ? <>
      <ActivityRows title={t('Reviews')} empty={t('No reviews yet.')} rows={result.activity.reviews} />
      <ActivityRows title={t('Comments')} empty={t('No comments yet.')} rows={result.activity.comments} />
    </> : <p className="hint" role="status">{t(result?.error ?? 'Loading…')}</p>}
    <InlineReviewComments key={pr.url} root={root} number={pr.number} url={pr.url} />
  </>
}

/** A pull request's checks, read when its tab is first shown. */
function PullRequestChecks({ root, pr }: { root: string; pr: PullRequest }) {
  const [checks, setChecks] = useState<readonly PullRequestCheck[] | null>()
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestChecks([{ root, number: pr.number }]).then(
      (found) => { if (live) setChecks(found[`${root}\n${pr.number}`] ?? []) },
      () => { if (live) setChecks(null) },
    )
    return () => { live = false }
  }, [root, pr.number])
  if (checks === undefined) return <p className="hint" role="status">{t('Loading…')}</p>
  if (checks === null) return <p className="hint" role="status">{t('Its checks could not be read.')}</p>
  if (!checks.length) return <p className="hint" role="status">{t('No checks have run.')}</p>
  return <>
    <p className="hint">{checksSummary(checks)}</p>
    <CheckRows root={root} number={pr.number} checks={checks} />
  </>
}

/**
 * A session's pull request inside the app: its reviews and comments, commits, checks and the
 * files it changes, in tabs. Each tab is read from GitHub when first shown, and kept while the
 * view is open.
 */
export function PullRequestActivityDialog({ root, pr, onClose }: { root: string; pr: PullRequest; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const closeButton = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState<PullRequestTab>('conversation')
  const [shown, setShown] = useState<ReadonlySet<PullRequestTab>>(() => new Set(['conversation']))
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const canReview = pr.state === 'open' || pr.state === 'draft'
  const draft = useReviewDraft(pr.url)
  const comments = draft.comments.length + draft.writing.filter((u) => !u.of).length
  const [reviewing, setReviewing] = useState(false)
  const sentBefore = useRef(draft.sent)
  const sentReviews = draft.sent - sentBefore.current
  const [filesRound, setFilesRound] = useState(0)
  // A review with comments on lines needs the files too, to see that the lines are still the same.
  const files = useParts(root, pr.number, 'files', shown.has('files') || (reviewing && draft.comments.length > 0), filesRound)
  const choose = (next: PullRequestTab, focus = false) => {
    setTab(next)
    setShown((had) => (had.has(next) ? had : new Set([...had, next])))
    if (focus) tabs.current[PULL_REQUEST_TABS.findIndex((x) => x.id === next)]?.focus()
  }
  useEffect(() => { dialog.current?.showModal() }, [])
  // Also when it was sent from this view before it was closed and opened again.
  useEffect(() => {
    if (!sentReviews) return
    setReviewing(false)
    setTab('conversation')
  }, [sentReviews])
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  return <dialog
    ref={dialog}
    className="modal pr-activity"
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}
    onMouseDown={(event) => {
      if (event.target !== event.currentTarget) return
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
    }}
  >
    <header className="modal-head">
      <h1 id={title}>{t('Pull request #{number}', { number: pr.number })}</h1>
      {canReview && <button type="button" className="mini" aria-expanded={reviewing} onClick={() => setReviewing((on) => !on)}>
        {comments ? t('Write a review ({n})', { n: comments }) : t('Write a review')}
      </button>}
      <button type="button" className="mini" onClick={() => window.open(pr.url)}>{t('Open on GitHub')}</button>
      <button ref={closeButton} type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close} autoFocus>×</button>
    </header>
    {pr.title && <p className="pr-view-title">{pr.title}</p>}
    {sentReviews > 0 && !reviewing && <p className="pr-review-sent" role="status">{t('Review sent.')}</p>}
    {canReview && reviewing && <ReviewForm root={root} pr={pr} draft={draft} files={files} onClose={() => setReviewing(false)}
      onReadAgain={() => { setFilesRound((n) => n + 1); choose('files') }} />}
    <div className="pr-view-tabs" role="tablist" aria-label={t('Pull request #{number}', { number: pr.number })}
      onKeyDown={(event) => {
        const at = PULL_REQUEST_TABS.findIndex((x) => x.id === tab)
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        const to = event.key === 'Home' ? 0 : event.key === 'End' ? PULL_REQUEST_TABS.length - 1 : step ? (at + step + PULL_REQUEST_TABS.length) % PULL_REQUEST_TABS.length : -1
        if (to < 0) return
        event.preventDefault()
        choose(PULL_REQUEST_TABS[to]!.id, true)
      }}>
      {PULL_REQUEST_TABS.map((x, i) => <button key={x.id} ref={(el) => { tabs.current[i] = el }} type="button" role="tab"
        id={`${title}-${x.id}`} aria-controls={`${title}-${x.id}-panel`} aria-selected={tab === x.id} tabIndex={tab === x.id ? 0 : -1}
        onClick={() => choose(x.id)}>{t(x.label)}</button>)}
    </div>
    {PULL_REQUEST_TABS.filter((x) => shown.has(x.id)).map((x) => <div key={x.id} role="tabpanel" id={`${title}-${x.id}-panel`}
      aria-labelledby={`${title}-${x.id}`} className="pr-view-panel" hidden={tab !== x.id}>
      {x.id === 'conversation' ? <PullRequestConversation key={sentReviews} root={root} pr={pr} />
        : x.id === 'checks' ? <PullRequestChecks root={root} pr={pr} />
        : x.id === 'commits' ? <PullRequestCommits root={root} pr={pr} />
        : <PullRequestFiles reply={files} pr={pr} notes={canReview ? draft.notesOn : undefined} />}
    </div>)}
  </dialog>
}

/** How the checks stand, in words: how many failed, run and passed. */
export function checksSummary(checks: readonly PullRequestCheck[]): string {
  const count = (s: CheckState[]) => checks.filter((c) => s.includes(c.state)).length
  const parts = [
    [count(['fail', 'cancelled']), '{n} failed'],
    [count(['pending']), '{n} running'],
    [count(['pass']), '{n} passed'],
    [count(['skipped']), '{n} skipped'],
  ] as const
  return parts.flatMap(([n, words]) => (n ? [t(words, { n })] : [])).join(', ')
}

/**
 * The mark of an open pull request's checks, beside its number: ✓ all passed, ✕ some failed, ●
 * running. It opens their list. Nothing when the pull request is not open or has no checks.
 */
export function ChecksMark(props: { root?: string; pr: PullRequest; checks: readonly PullRequestCheck[] | undefined; onFix?: () => Promise<string | null> }) {
  const { pr, checks } = props
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const mark = checksMark(checks)
  if (!mark || !checks || (pr.state !== 'open' && pr.state !== 'draft')) return null
  const label = t('Checks of pull request #{number}: {summary}', { number: String(pr.number), summary: checksSummary(checks) })
  return (
    <>
      <button
        type="button"
        className={`s-checks checks-${mark}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={at !== null}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          setAt(at ? null : { left: r.left, top: r.bottom + 4 })
        }}
      >
        {mark === 'pass' ? '✓' : mark === 'fail' ? '✕' : '●'}
      </button>
      {at && <ChecksList root={props.root} pr={pr} checks={checks} at={at} onFix={props.onFix} onClose={() => setAt(null)} />}
    </>
  )
}

/** A pull request's checks, each opening its page, and a failed GitHub Actions job's log shown under them. */
export function CheckRows(props: { root?: string; number: number; checks: readonly PullRequestCheck[] }) {
  const { root, number, checks } = props
  const [job, setJob] = useState<{ name: string; link: string }>()
  const [log, setLog] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestCheckLog>>>()
  useEffect(() => {
    if (!job || !root) return
    let live = true
    void window.oyakata.pullRequestCheckLog(root, number, job.link).then(
      (result) => { if (live) setLog(result) },
      () => { if (live) setLog({ ok: false, error: 'The failed job log could not be read.' }) },
    )
    return () => { live = false }
  }, [job, root, number])
  return <>
    <ul className="checks-rows">
      {checks.map((c, i) => (
        <li key={`${c.name}\n${i}`} className={`check-row check-${c.state}`}>
          <span className="check-icon" aria-hidden="true">
            {STATE_ICON[c.state]}
          </span>
          {c.link ? (
            <button type="button" className="check-name" title={c.link} onClick={() => window.open(c.link)}>
              {c.name}
            </button>
          ) : (
            <span className="check-name">{c.name}</span>
          )}
          {c.workflow && <span className="check-workflow">{c.workflow}</span>}
          <span className="check-state">{t(STATE_LABEL[c.state])}</span>
          {root && c.state === 'fail' && c.link && actionsJobOf(c.link) &&
            <button type="button" className="mini check-log" aria-label={t('View failed log for {name}', { name: c.name })}
              onClick={() => {
                setLog(undefined)
                if (c.link) setJob(job?.link === c.link ? undefined : { name: c.name, link: c.link })
              }}>{t('View log')}</button>}
        </li>
      ))}
    </ul>
    {job && <section className="check-log-view" aria-label={t('Failed log for {name}', { name: job.name })}>
      <p className="menu-heading">{t('Failed log for {name}', { name: job.name })}</p>
      {log?.ok ? <pre tabIndex={0}>{log.text}</pre> : <p className="menu-note" role="status">{t(log?.error ?? 'Loading…')}</p>}
    </section>}
  </>
}

/** The list of a pull request's checks (failing and running first), each opening its page; and fixing the failing ones. */
function ChecksList(props: { root?: string; pr: PullRequest; checks: readonly PullRequestCheck[]; at: { left: number; top: number }; onFix?: () => Promise<string | null>; onClose: () => void }) {
  const { pr, checks, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
  const [fixing, setFixing] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  useMenuDismiss(ref, onClose)
  const place = useInWindow(ref, props.at.left, props.at.top)
  const failing = failingChecks(checks).length
  const fix = () => {
    if (!props.onFix) return
    setFixing(true)
    setRefused(null)
    void props.onFix().then((why) => {
      setFixing(false)
      if (why) setRefused(why)
      else onClose()
    })
  }
  return (
    <div
      ref={ref}
      className="options-menu checks-list"
      role="dialog"
      aria-label={t('Checks of pull request #{number}', { number: String(pr.number) })}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <p className="menu-heading">
        {t('Checks of pull request #{number}', { number: String(pr.number) })} · {checksSummary(checks)}
      </p>
      <CheckRows root={props.root} number={pr.number} checks={checks} />
      {refused && <p className="menu-note checks-why">{refused}</p>}
      <div className="checks-actions">
        {failing > 0 && props.onFix && (
          <button type="button" className="primary" disabled={fixing} title={t('Puts a message asking the agent to fix them in the session’s box: read it over and send it.')} onClick={fix}>
            {fixing ? t('Reading the logs…') : t('Fix failing checks')}
          </button>
        )}
        <button type="button" className="mini" onClick={() => window.open(pr.url)}>
          {t('Open the pull request')}
        </button>
      </div>
    </div>
  )
}
