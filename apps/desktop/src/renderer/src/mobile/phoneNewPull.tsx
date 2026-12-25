// Making the pull request of a session's branch from the phone: a screen over its changes that says
// where it would be made, from which branch into which and as whom, with its title and description to
// write. It is asked for once; with no answer the screen says that it is not known, and offers to
// look, not to press again. What was written stays on the phone until one is there.

import { useEffect, useRef, useState } from 'react'
import { PULL_BODY_MAX, PULL_TITLE_MAX, type MobileNewPull, type MobileNewPullMoved, type MobileOpenPull } from '@oyakata/core'
import { t } from '../i18n'
import { makePhonePull, newPullOf, writePullWords } from './bridge'
import { draftOf, keepDraft } from './phoneComments'
import { Over } from './phoneOver'
import './phonePull.css'

const MOVED: Record<MobileNewPullMoved, string> = {
  to: 'Where it goes changed after you looked.',
  branch: 'The branch changed after you looked.',
  commits: 'The commits changed after you looked.',
  base: 'The default branch changed after you looked.',
  account: 'The GitHub account changed after you looked.',
  unread: 'It has to be read again.',
}

/** Where the last press left it, when it did not end in a pull request of ours. */
type Said = { why: 'changed'; moved: MobileNewPullMoved } | { why: 'open'; open: MobileOpenPull } | { why: 'unknown' | 'unanswered' }

/** `onFound`: the branch has a pull request now; `made`: it was made from here. */
export function PhoneNewPull(props: { sessionId: string; title: string; onFound: (made: boolean) => void }) {
  const { sessionId } = props
  const [pull, setPull] = useState<MobileNewPull>()
  const [written, setWritten] = useState({ title: '', body: '' })
  const [asDraft, setAsDraft] = useState(false)
  const [busy, setBusy] = useState<'reading' | 'writing' | 'making' | ''>('reading')
  const [error, setError] = useState('')
  const [notMade, setNotMade] = useState(false)
  const [said, setSaid] = useState<Said>()
  const gone = useRef(false)
  /** The title it was asked for with, while it is not known what became of it. */
  const pressed = useRef('')
  const keyOf = (branch: string) => `${sessionId}\n${branch}\nnew`

  const finish = (branch: string) => {
    const kept = draftOf(keyOf(branch))
    if (pull?.branch === branch && kept?.title === written.title && kept.text === written.body) keepDraft(keyOf(branch), null)
    props.onFound(true)
    if (!gone.current) history.back()
  }
  const read = async () => {
    setBusy('reading')
    setError('')
    const answer = await newPullOf(sessionId)
    if (gone.current) return
    setBusy('')
    if (!answer || 'error' in answer) return setError(answer?.error ?? 'The pull request could not be read from the computer.')
    const { pull: now, open } = answer
    // One of this title was not there before the press: it is the one asked for.
    if (open && pressed.current && open.title === pressed.current) return finish(now.branch)
    setPull(now)
    setNotMade(!open && !!pressed.current)
    pressed.current = ''
    setSaid(open && { why: 'open', open })
    if (open) return props.onFound(false)
    const kept = draftOf(keyOf(now.branch))
    setWritten({ title: kept?.title ?? now.title, body: kept?.text ?? '' })
  }
  useEffect(() => {
    gone.current = false
    void read()
    return () => {
      gone.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const change = (next: { title: string; body: string }) => {
    setWritten(next)
    if (pull) keepDraft(keyOf(pull.branch), { title: next.title, text: next.body })
  }
  const write = async () => {
    if (!pull || busy) return
    setBusy('writing')
    setError('')
    const words = await writePullWords(sessionId, pull.stamp)
    if (gone.current) return
    setBusy('')
    if (words.ok) change({ title: words.title, body: words.body })
    else setError(words.error)
  }
  const title = written.title.trim()
  const make = async () => {
    if (!pull || busy || !title) return
    setBusy('making')
    setError('')
    setNotMade(false)
    // Kept also when nothing was changed in it: this page may close before it hears.
    change(written)
    const done = await makePhonePull(sessionId, { stamp: pull.stamp, title, body: written.body, draft: asDraft })
    if (done.ok) return finish(pull.branch)
    if (done.why === 'open') props.onFound(false)
    if (gone.current) return
    setBusy('')
    if (done.why === 'refused') return setError(done.error)
    if (done.why === 'unknown' || done.why === 'unanswered') pressed.current = title
    setSaid(done)
  }

  const reading = busy === 'reading'
  const leave = (words = 'Cancel') => <button type="button" className="phone-new" disabled={busy === 'making'} onClick={() => history.back()}>{t(words)}</button>
  const again = (words: string, first = false) => <button type="button" className={first ? 'phone-start' : 'phone-new'} disabled={reading} onClick={() => void read()}>{reading ? t('Reading…') : t(words)}</button>
  const problem = error && <p role="alert">{t(error)}</p>
  return (
    <Over title={t('Create pull request')} detail={props.title}>
      <div className="phone-pull">
        {pull && (
          <dl>
            <dt>{t('Created in')}</dt>
            <dd>{pull.to}</dd>
            <dt>{t('Branch')}</dt>
            <dd>{pull.branch} → {pull.base}</dd>
          </dl>
        )}
        {!pull ? (
          <>
            {reading && <p className="hint" role="status">{t('Loading…')}</p>}
            {problem && <>{problem}{again('Try again')}{leave()}</>}
          </>
        ) : said?.why === 'open' ? (
          <>
            <p className="phone-pull-said" role="status"><b>{t('This branch already has an open pull request.')}</b><br />#{said.open.number} {said.open.title}</p>
            <a className="phone-start" href={said.open.url} target="_blank" rel="noreferrer">{t('Open the pull request')}</a>
            {leave('Back to the changes')}
          </>
        ) : said?.why === 'changed' ? (
          <>
            <p className="phone-pull-said" role="alert"><b className="fail">{t(MOVED[said.moved])}</b><br />{t('No pull request was made. The title and the description you wrote are kept.')}</p>
            {problem}
            {again('Read how it is now', true)}
            {leave()}
          </>
        ) : said ? (
          <>
            <p className="phone-pull-said" role="status">
              <b>{t('It is not known whether the pull request was made.')}</b><br />
              {t(said.why === 'unanswered' ? 'The computer did not answer. Before you press again, see how it stands on GitHub now.' : 'GitHub did not answer. Before you press again, see how it stands there now.')}
            </p>
            {problem}
            {again('Check how it stands', true)}
            <a className="phone-new" href={`https://github.com/${pull.to}/pulls`} target="_blank" rel="noreferrer">{t('Open on GitHub')}</a>
          </>
        ) : (
          <>
            {notMade && <p role="status">{t('The pull request was not made. You can try again.')}</p>}
            {pull.words && <button type="button" className="phone-new phone-pull-words" disabled={!!busy} onClick={() => void write()}>{t(busy === 'writing' ? 'Generating with AI…' : 'Generate with AI')}</button>}
            <label className="phone-pull-field">{t('Pull request title')}
              <input type="text" dir="auto" maxLength={PULL_TITLE_MAX} value={written.title} disabled={!!busy} onChange={(e) => change({ ...written, title: e.target.value })} />
            </label>
            <label className="phone-pull-field">{t('Pull request description')}
              <textarea rows={4} dir="auto" maxLength={PULL_BODY_MAX} value={written.body} disabled={!!busy} onChange={(e) => change({ ...written, body: e.target.value })} />
            </label>
            <label className="phone-pull-switch"><span>{t('Create as draft')}</span><input type="checkbox" checked={asDraft} disabled={!!busy} onChange={(e) => setAsDraft(e.target.checked)} /></label>
            <p className="hint">{t('This will be posted to GitHub as @{login} using gh.', { login: pull.login })}</p>
            {problem}
            <button type="button" className="phone-start" disabled={!!busy || !title} onClick={() => void make()}>{t(busy === 'making' ? 'Sending…' : asDraft ? 'Create draft pull request' : 'Create pull request')}</button>
            {leave()}
          </>
        )}
      </div>
    </Over>
  )
}
