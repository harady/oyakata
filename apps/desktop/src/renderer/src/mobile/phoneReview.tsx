// Reviewing the pull request of a session's branch from the phone: a few words on the whole, and a
// comment, an approval or changes asked for. Comments on lines are written on the computer. What is
// written stays on the phone until it is known to be on GitHub; sent again, it is looked for there first.

import { useId, useState } from 'react'
import { COMMENT_MAX, REVIEW_VERDICTS, reviewHasContent, type MobilePull, type ReviewVerdict } from '@oyakata/core'
import { t } from '../i18n'
import { BLOCKER_TEXT } from '../mergeWords'
import { VERDICT_LABEL } from '../reviewState'
import { sendPhoneReview } from './bridge'
import { draftOf, keepDraft, type Draft } from './phoneComments'
import { Over } from './phoneOver'
import { PullHead, usePull } from './phonePull'

export function PhoneReview(props: { sessionId: string; pull: MobilePull; onChanged: () => void }) {
  const { sessionId, onChanged } = props
  const { number, url } = props.pull
  const [error, setError] = useState('')
  const [moved, setMoved] = useState(false)
  const { pull, reading, failed, read, gone } = usePull(sessionId, number, () => {
    setMoved(false)
    setError('')
  })
  const key = `${sessionId}\n${number}\nreview`
  const [draft, setDraft] = useState<Draft>(() => draftOf(key) ?? { text: '' })
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const who = useId()
  const change = (next: Draft) => {
    setDraft(next)
    keepDraft(key, next)
  }
  const verdict: ReviewVerdict = pull?.own ? 'comment' : draft.verdict ?? 'comment'
  const ready = !!pull && reviewHasContent({ verdict, body: draft.text, comments: [] })
  const send = async () => {
    if (!ready || sending) return
    setSending(true)
    setError('')
    // Noted before it goes: this page may close before it hears.
    keepDraft(key, { ...draft, verdict, again: true })
    const done = await sendPhoneReview(sessionId, { number, login: pull.login, verdict, body: draft.text, head: pull.head, ...(draft.again ? { again: true } : {}) })
    // A review opened again while this one was sent may have other words or another verdict.
    if (done.ok) {
      const kept = draftOf(key)
      if (kept?.text === draft.text && kept.verdict === verdict) keepDraft(key, null)
    } else if (!gone.current) change({ ...draft, verdict, ...(done.unanswered || draft.again ? { again: true } : { again: undefined }) })
    onChanged()
    if (gone.current) return
    setSending(false)
    setSent(done.ok)
    if (done.ok) return
    setMoved(!!done.moved)
    setError(t(done.error, { said: done.said ?? '' }))
  }
  const leave = (words = 'Cancel') => <button type="button" className="phone-new" disabled={sending} onClick={() => history.back()}>{t(words)}</button>
  const again = (words: string) => <button type="button" className="phone-new" disabled={reading} onClick={() => void read()}>{reading ? t('Reading…') : t(words)}</button>
  return (
    <Over title={t('Review')} detail={t('Pull request #{number}', { number: String(number) })}>
      <div className="phone-pull">
        {!pull && reading && <p className="hint" role="status">{t('Loading…')}</p>}
        {!pull && failed && <><p role="alert">{t(failed)}</p>{again('Try again')}{leave()}</>}
        {pull && <PullHead pull={pull} checks={sent ? null : pull.checks} />}
        {pull && (sent ? (
          <><p className="phone-pull-checks" role="status"><b className="pass" aria-hidden="true">✓</b><span>{t('The review was sent.')}</span></p>{leave('Back to the changes')}</>
        ) : pull.blocker === 'closed' ? (
          <><p role="status">{t(BLOCKER_TEXT.closed)}</p>{leave()}</>
        ) : (
          <>
            {!pull.own && <p><a href={`${url}/files`} target="_blank" rel="noreferrer">{t('See the changes on GitHub')}</a></p>}
            <textarea rows={3} dir="auto" maxLength={COMMENT_MAX} value={draft.text} disabled={sending} aria-label={t('What you think of the whole')} placeholder={t('What you think of the whole')} aria-describedby={who}
              onChange={(e) => change({ ...draft, text: e.target.value })} />
            {pull.own ? <p>{t('This is your own pull request: GitHub takes only comments on it from you.')}</p> : (
              <fieldset disabled={sending} aria-label={t('What the review says')}>
                {REVIEW_VERDICTS.map((v) => <label key={v}><input type="radio" name="phone-review" value={v} checked={verdict === v} onChange={() => change({ ...draft, verdict: v })} />{t(VERDICT_LABEL[v])}</label>)}
              </fieldset>
            )}
            {error && <p role="alert">{error}</p>}
            {moved ? <>{failed && <p role="alert">{t(failed)}</p>}{again('Read how it is now')}</> : (
              <>
                <p className="hint" id={who}>{t('This will be posted to GitHub as @{login} using gh.', { login: pull.login })}</p>
                <button type="button" className="phone-start" disabled={!ready || sending || reading} onClick={() => void send()}>{sending ? t('Sending…') : t('Submit review')}</button>
              </>
            )}
            {leave()}
          </>
        ))}
      </div>
    </Over>
  )
}
