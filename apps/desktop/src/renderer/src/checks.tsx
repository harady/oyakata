// A session's pull request's checks (CI), beside its number in the sidebar: a mark (passed,
// failing, running) that opens their list, with a way to ask the session's agent to fix the
// failing ones. Asking only puts the message in the session's box: the person reads it and sends it.

import { useEffect, useId, useRef, useState } from 'react'
import { actionsJobOf, checksMark, failingChecks, type CheckState, type PullRequest, type PullRequestActivityRow, type PullRequestCheck } from '@oyakata/core'
import { GITHUB_REACTIONS, type PullRequestReviewComment } from '../../shared/api'
import { t } from './i18n'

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
  const [action, setAction] = useState<{ comment: PullRequestReviewComment; kind: 'reply' | 'reaction' }>()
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
    setAction({ comment, kind })
  }
  const send = async () => {
    if (!action || !actor?.ok || sending) return
    setSending(true)
    setError('')
    const target = { url, login: actor.login, id: action.comment.id }
    try {
      const result = await window.oyakata.writePullRequestReviewComment(root, number, action.kind === 'reply'
        ? { ...target, kind: 'reply', body }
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

/** Reviews and comments for the current pull request. */
export function PullRequestActivityDialog({ root, pr, onClose }: { root: string; pr: PullRequest; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const closeButton = useRef<HTMLButtonElement>(null)
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestActivity>>>()
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestActivity(root, pr.number).then(
      (result) => { if (live) setResult(result) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, pr.number])
  useEffect(() => { dialog.current?.showModal() }, [])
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
      <h1 id={title}>{t('Activity for pull request #{number}', { number: pr.number })}</h1>
      <button ref={closeButton} type="button" className="mini" aria-label={t('Close')} onClick={close} autoFocus>×</button>
    </header>
    {result?.ok ? <>
      <ActivityRows title={t('Reviews')} empty={t('No reviews yet.')} rows={result.activity.reviews} />
      <ActivityRows title={t('Comments')} empty={t('No comments yet.')} rows={result.activity.comments} />
    </> : <p className="hint" role="status">{t(result?.error ?? 'Loading…')}</p>}
    <InlineReviewComments key={pr.url} root={root} number={pr.number} url={pr.url} />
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
export function ChecksMark(props: { root?: string; pr: PullRequest; checks: readonly PullRequestCheck[] | undefined; onFix: () => Promise<string | null> }) {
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
          setAt(at ? null : { left: Math.min(r.left, window.innerWidth - 340), top: Math.min(r.bottom + 4, window.innerHeight - 280) })
        }}
      >
        {mark === 'pass' ? '✓' : mark === 'fail' ? '✕' : '●'}
      </button>
      {at && <ChecksList root={props.root} pr={pr} checks={checks} at={at} onFix={props.onFix} onClose={() => setAt(null)} />}
    </>
  )
}

/** The list of a pull request's checks (failing and running first), each opening its page; and fixing the failing ones. */
function ChecksList(props: { root?: string; pr: PullRequest; checks: readonly PullRequestCheck[]; at: { left: number; top: number }; onFix: () => Promise<string | null>; onClose: () => void }) {
  const { pr, checks, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
  const [job, setJob] = useState<{ name: string; link: string }>()
  const [log, setLog] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestCheckLog>>>()
  useEffect(() => {
    if (!job || !props.root) return
    let live = true
    void window.oyakata.pullRequestCheckLog(props.root, pr.number, job.link).then(
      (result) => { if (live) setLog(result) },
      () => { if (live) setLog({ ok: false, error: 'The failed job log could not be read.' }) },
    )
    return () => { live = false }
  }, [job, props.root, pr.number])
  const [fixing, setFixing] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  useEffect(() => {
    // Taken first: Esc closes the list and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [onClose])
  const failing = failingChecks(checks).length
  const fix = () => {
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
      style={{ left: props.at.left, top: props.at.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <p className="menu-heading">
        {t('Checks of pull request #{number}', { number: String(pr.number) })} · {checksSummary(checks)}
      </p>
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
            {props.root && c.state === 'fail' && c.link && actionsJobOf(c.link) &&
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
      {refused && <p className="menu-note checks-why">{refused}</p>}
      <div className="checks-actions">
        {failing > 0 && (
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
