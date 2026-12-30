// Pushing from the phone's page: a screen over the changes that says where the commits go and which
// they are, and sends them when pressed. What it sends is only what it shows (see phonePush.ts on
// the computer). It never says a push failed, or was made, when no answer came: origin is asked.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { MobilePush, MobilePushWhy } from '@oyakata/core'
import { inOneLine, t } from '../i18n'
import { phonePushArrived, phonePushOf, pushPhoneCommits } from './bridge'
import { Over } from './phoneOver'

/** What is the matter, and what to do about it. */
const WHY: Record<MobilePushWhy | 'unknown', [string, string?]> = {
  changed: ['The branch or its commits changed after you looked.', 'Nothing was sent.'],
  diverged: ['Origin has other commits.', 'Nothing was sent. Bring them in on the computer, then push.'],
  secret: ['A file in these commits looks like a secret or a key.', 'Push on the computer.'],
  many: ['There are more commits than a phone can look through.', 'Push on the computer.'],
  busy: ['A Git operation is already running here.'],
  git: ['Git could not push.', 'See the computer for details.'],
  untrusted: ['This folder is not trusted yet.', 'On your computer, open Changes for this folder, press Commit or Push, and answer the question there.'],
  unknown: ['It is not known whether the push arrived.', 'No answer came from the computer.'],
}

type Step = 'reading' | 'unread' | 'none' | 'look' | 'sending' | 'unknown' | 'asking' | 'sent' | MobilePushWhy

/** `onSent`: they are on origin. `onMakePull`: a pull request can be made of them now. */
export function PhonePush(props: { sessionId: string; title: string; uncommitted: number; onSent: () => void; onMakePull?: () => void }) {
  const { sessionId, onMakePull } = props
  const [push, setPush] = useState<MobilePush | null>(null)
  const [step, setStep] = useState<Step>('reading')
  // Read back from origin after an answer was lost: said over what is still to send.
  const [missing, setMissing] = useState(false)
  // Where origin says the branch's review is started or goes on.
  const [link, setLink] = useState<string>()
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const read = useCallback(async () => {
    setStep('reading')
    const now = await phonePushOf(sessionId)
    if (gone.current) return
    if (now === 'none') return setStep('none')
    if (now) setPush(now)
    setStep(now === undefined ? 'unread' : now ? (now.why ?? 'look') : 'changed')
  }, [sessionId])
  useEffect(() => {
    void read()
  }, [read])
  const sent = step === 'sent'
  const tellSent = useRef(props.onSent)
  tellSent.current = props.onSent
  useEffect(() => {
    if (sent) tellSent.current()
  }, [sent])

  const send = async () => {
    if (!push || step !== 'look') return
    setMissing(false)
    setStep('sending')
    const done = await pushPhoneCommits(sessionId, push.stamp)
    if (!gone.current) setLink(done.ok ? done.url : undefined)
    if (!gone.current) setStep(done.ok ? 'sent' : done.why === 'unsure' ? 'unknown' : done.why)
  }
  const askOrigin = async () => {
    if (!push) return
    setStep('asking')
    const arrived = await phonePushArrived(sessionId, push.stamp)
    if (gone.current) return
    if (arrived !== 'missing') return setStep(arrived === 'there' ? 'sent' : 'unknown')
    setMissing(true)
    await read()
  }

  const n = push?.commits.length ?? 0
  const looking = step === 'look' || step === 'sending'
  const unsure = step === 'unknown' || step === 'asking'
  const why = unsure ? WHY.unknown : step in WHY ? WHY[step as MobilePushWhy] : undefined
  const back = (words: string) => <button type="button" className="phone-new" onClick={() => history.back()}>{words}</button>
  return (
    <Over title={t('Push')} detail={props.title}>
      <div className="phone-files phone-to-push">
        {push && (
          <dl>
            <dt>{t('Goes to')}</dt>
            <dd>{push.to}</dd>
            <dt>{t('Branch')}</dt>
            <dd>{push.branch}</dd>
          </dl>
        )}
        {push && looking && (
          <ul aria-label={t('Commits')}>
            {push.commits.map((c) => <li key={c.id}><code>{c.id}</code> <span>{c.subject}</span></li>)}
          </ul>
        )}
        {missing && step === 'look' && <p className="phone-note" role="status">{t('The commits did not reach origin. You can push them again.')}</p>}
        {looking && props.uncommitted > 0 && <p className="phone-note">{t(props.uncommitted === 1 ? '1 file that is not committed is not sent.' : '{n} files that are not committed are not sent.', { n: props.uncommitted })}</p>}
        {push?.isDefault && looking && <p className="phone-push-stop">{t('{branch} is the default branch. This goes straight in, without a pull request.', { branch: push.branch })}</p>}
        {push?.submodules && looking && <p className="phone-push-stop">{t('No remote is known to have the current commit of {names}. Others cannot get {names} until you push it in the submodule\'s own folder.', { names: inOneLine(push.submodules) })}</p>}
        {step === 'reading' && <p className="phone-note" role="status">{t('Loading…')}</p>}
        {step === 'unread' && <p className="phone-note" role="status">{t('The changes could not be read from the computer.')}</p>}
        {step === 'none' && <p role="status">{t('There is nothing to push.')}</p>}
        {step === 'sent' && <p role="status">✓ {t(n === 1 ? 'Pushed 1 commit.' : 'Pushed {n} commits.', { n })}</p>}
        {why && <p className="phone-push-stop" role="status"><b>{t(why[0])}</b> {why[1] && t(why[1])}</p>}
        {looking && (
          <button type="button" className="phone-new phone-push-go" disabled={step === 'sending'} onClick={() => void send()}>
            {step === 'sending' ? t('Pushing…') : push?.isDefault
              ? t(n === 1 ? 'Push 1 commit to {branch}' : 'Push {n} commits to {branch}', { n, branch: push.branch })
              : t(n === 1 ? 'Push 1 commit' : 'Push {n} commits', { n })}
          </button>
        )}
        {(step === 'changed' || step === 'unread' || step === 'busy' || step === 'untrusted') && <button type="button" className="phone-new phone-push-go" onClick={() => void read()}>{t('Read how it is now')}</button>}
        {unsure && <button type="button" className="phone-new phone-push-go" disabled={step === 'asking'} onClick={() => void askOrigin()}>{step === 'asking' ? t('Checking…') : t('Check whether it arrived')}</button>}
        {sent && link && <a className="phone-new" href={link} target="_blank" rel="noreferrer">{t('Open on {host}', { host: new URL(link).hostname })}</a>}
        {sent && onMakePull && <button type="button" className="phone-new phone-push-go" onClick={onMakePull}>{t('Create pull request…')}</button>}
        {looking || step === 'changed' ? back(t('Cancel')) : step !== 'reading' && back(t('Back to changes'))}
      </div>
    </Over>
  )
}
