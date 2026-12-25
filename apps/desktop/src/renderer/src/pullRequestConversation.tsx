// The Conversation tab of a pull request's view: its description, reviews and comments, and the
// threads on its lines, each under the lines it is about, with a way to answer.

import { useEffect, useState } from 'react'
import { commentThreads, type PullRequest, type PullRequestActivityRow } from '@oyakata/core'
import { GITHUB_REACTIONS } from '../../shared/api'
import { dateLocale, t } from './i18n'
import { PullRequestDescription, type EditState } from './pullRequestDescription'
import { OthersWords } from './othersWords'
import { ReviewSuggestion } from './reviewSuggestion'
import { reviewStateText } from './reviewState'

type Threads = Awaited<ReturnType<typeof window.oyakata.listPullRequestReviewComments>>
type Viewer = Awaited<ReturnType<typeof window.oyakata.pullRequestReviewActor>>

/** The comments on lines, which of their threads are resolved (null when that cannot be read), and the account that resolves them. */
async function readThreads(root: string, number: number): Promise<Threads & { resolved?: Readonly<Record<number, boolean>> | null; viewer?: Viewer }> {
  const read = await window.oyakata.listPullRequestReviewComments(root, number)
  if (!read.ok || !read.comments.length) return read
  const [resolved, viewer] = await Promise.all([
    window.oyakata.resolvedPullRequestThreads(root, number).catch(() => null),
    window.oyakata.pullRequestReviewActor(root, number).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' })),
  ])
  return { ...read, resolved, viewer }
}

function ActivityRows(props: { title: string; empty: string; rows: readonly PullRequestActivityRow[] }) {
  return <section className="pr-activity-section" aria-label={props.title}>
    <h2>{props.title}</h2>
    {props.rows.length === 0 ? <p className="hint">{props.empty}</p> : <ul>
      {props.rows.map((row, i) => <li key={i}>
        <header><b>{row.author || t('Unknown author')}</b>
          {reviewStateText(row.state) && <span>{reviewStateText(row.state)}</span>}
          {row.at && <time dateTime={row.at}>{new Date(row.at).toLocaleString(dateLocale())}</time>}
        </header>
        {row.body && <OthersWords className="pr-words" text={row.body} />}
      </li>)}
    </ul>}
  </section>
}

function InlineReviewComments({ root, number, url, sentReviews }: { root: string; number: number; url: string; sentReviews: number }) {
  const [load, setLoad] = useState(0)
  const [result, setResult] = useState<Awaited<ReturnType<typeof readThreads>>>()
  const [action, setAction] = useState<{ id: number; kind: 'reply' | 'reaction'; above: number }>()
  const [actor, setActor] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestReviewActor>>>()
  const [body, setBody] = useState('')
  const [reaction, setReaction] = useState<ReviewCommentReaction>('+1')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [posted, setPosted] = useState('')
  useEffect(() => {
    let live = true
    void readThreads(root, number).then(
      (result) => { if (live) setResult(result) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [load, root, number, sentReviews])
  useEffect(() => {
    if (!action) return
    let live = true
    void window.oyakata.pullRequestReviewActor(root, number).then(
      (result) => { if (live) setActor(result) },
      () => { if (live) setActor({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [action, root, number])
  const start = (id: number, kind: 'reply' | 'reaction') => {
    setActor(undefined)
    setBody('')
    setReaction('+1')
    setError('')
    setPosted('')
    setAction({ id, kind, above: result?.ok ? Math.max(0, ...result.comments.map((c) => c.id)) : 0 })
  }
  /** The thread being resolved, or the one that could not be and why. */
  const [marking, setMarking] = useState<{ id: number; error?: string }>()
  const mark = async (id: number, resolved: boolean) => {
    if (!result?.ok || !result.viewer?.ok) return
    setMarking({ id })
    setPosted('')
    const reply = await window.oyakata.resolvePullRequestThread(root, number, url, id, resolved, result.viewer.login).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    setMarking(reply.ok ? undefined : { id, error: reply.error })
    // Also after a refusal: the account, or the state of the thread, may be another by now.
    setLoad((count) => count + 1)
  }
  const send = async () => {
    if (!action || !actor?.ok || sending) return
    setSending(true)
    setError('')
    const target = { url, login: actor.login, id: action.id }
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
  const form = action && <div className="review-comment-form">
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
  </div>
  return <section className="pr-activity-section" aria-label={t('Inline review comments')}>
    <h2>{t('Inline review comments')}</h2>
    {result?.ok && result.resolved && result.viewer && <p className="hint">{result.viewer.ok ? t('Conversations are resolved on GitHub as @{login} using gh.', { login: result.viewer.login }) : t(result.viewer.error)}</p>}
    {!result ? <p className="hint" role="status">{t('Loading…')}</p>
      : !result.ok ? <div>
        <p className="hint" role="status">{t(result.error)}</p>
        <button type="button" className="mini" onClick={() => { setResult(undefined); setLoad((count) => count + 1) }}>{t('Try again')}</button>
      </div>
      : result.comments.length === 0 ? <p className="hint">{t('No inline review comments yet.')}</p> : <ul>
        {commentThreads(result.comments).map((thread) => {
          const [first] = thread.comments
          const resolved = !!result.resolved?.[thread.id]
          const place = <code className="review-comment-path">{first!.path}{first!.line ? ':' + first!.line : ''}</code>
          const talk = <>
            {first!.under && <pre className="pr-thread-lines">
              {first!.under.map((line, i) => <span key={i} className={`diff-line${line[0] === '+' ? ' add' : line[0] === '-' ? ' del' : ''}`}>{line}</span>)}
            </pre>}
            {thread.comments.map((comment) => <div key={comment.id} className="pr-thread-comment">
              <header><b>{comment.author || t('Unknown author')}</b>
                {comment.at && <time dateTime={comment.at}>{new Date(comment.at).toLocaleString(dateLocale())}</time>}
                {comment.reactions > 0 && <span>{t('{n} reactions', { n: comment.reactions })}</span>}
                <button type="button" className="mini" disabled={sending} onClick={() => start(comment.id, 'reaction')}>{t('Add reaction…')}</button>
              </header>
              <ReviewSuggestion key={comment.suggestionKey} root={root} number={number} comment={comment} />
              {action?.kind === 'reaction' && action.id === comment.id && form}
            </div>)}
            {action?.kind === 'reply' && action.id === thread.id ? form
              : <div className="review-comment-actions">
                <button type="button" className="mini" disabled={sending} onClick={() => start(thread.id, 'reply')}>{t('Reply…')}</button>
                {result.viewer?.ok && result.resolved && thread.id in result.resolved && <button type="button" className="mini" disabled={!!marking && !marking.error} onClick={() => void mark(thread.id, !resolved)}>
                  {t(resolved ? 'Unresolve conversation' : 'Resolve conversation')}
                </button>}
              </div>}
            {marking?.id === thread.id && marking.error && <p role="alert">{t(marking.error)}</p>}
          </>
          return <li key={thread.id} className="pr-thread">
            {resolved
              ? <details><summary>{place} <span className="pr-thread-resolved">{t('Resolved')}</span></summary>{talk}</details>
              : <>{place}{talk}</>}
          </li>
        })}
      </ul>}
    {result?.ok && result.resolved === null && <p className="hint" role="status">{t('Which of these are resolved could not be read from GitHub.')}</p>}
    {result?.ok && result.more && <p className="hint">{t('Not everything is shown here. See the rest on GitHub.')}</p>}
    {posted && <p role="status">{t(posted)}</p>}
  </section>
}

type ReviewCommentReaction = typeof GITHUB_REACTIONS[number]
const REACTION_LABEL: Record<ReviewCommentReaction, string> = {
  '+1': '👍 Thumbs up', '-1': '👎 Thumbs down', laugh: '😄 Laugh', confused: '😕 Confused',
  heart: '❤️ Heart', hooray: '🎉 Hooray', rocket: '🚀 Rocket', eyes: '👀 Eyes',
}

type ActivityProps = {
  root: string; pr: PullRequest; onTitle: (title: string) => void; onState: (state: EditState) => void; reviewSending: boolean
}

function Activity({ root, pr, onTitle, onState, reviewSending }: ActivityProps) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.pullRequestActivity>>>()
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestActivity(root, pr.number).then(
      (result) => { if (live) setResult(result) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, pr.number])
  if (!result?.ok) return <p className="hint" role="status">{t(result?.error ?? 'Loading…')}</p>
  return <>
    <PullRequestDescription root={root} number={pr.number} initial={result.edit} description={result.activity.description}
      onTitle={onTitle} onState={onState} reviewSending={reviewSending} />
    <ActivityRows title={t('Reviews')} empty={t('No reviews yet.')} rows={result.activity.reviews} />
    <ActivityRows title={t('Comments')} empty={t('No comments yet.')} rows={result.activity.comments} />
  </>
}

/** After a review, reload the activity and refresh the threads in place to keep a reply being written. */
export function PullRequestConversation({ editing, sentReviews, ...activity }: ActivityProps & { editing: boolean; sentReviews: number }) {
  const { root, pr } = activity
  return <>
    <Activity key={sentReviews} {...activity} />
    <div inert={editing}><InlineReviewComments root={root} number={pr.number} url={pr.url} sentReviews={sentReviews} /></div>
  </>
}
