// Merging the pull request of a session's branch from the phone: a screen over its changes that says
// what would be merged, into where, how its checks stand and as whom, read anew each time it opens.
// Nothing is written until its button is pressed, and it is pressed once: with no answer, the screen
// says that it is not known, and offers to look, not to press again.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MERGE_METHODS, mobilePullPath, type MergeMethod, type MobileChecks, type MobileMerge, type MobilePull, type MobilePullAsk } from '@oyakata/core'
import { inOneLine, sentences, t } from '../i18n'
import { BLOCKER_TEXT, METHOD_LABEL } from '../mergeWords'
import { agoText } from '../usage'
import { askOfPull, readFromComputer } from './bridge'
import { Over } from './phoneOver'
import './phonePull.css'

/** How the checks stand, in one line. */
export const checksText = (checks: MobileChecks): string => inOneLine(([
  [checks.failed, '{n} failed'],
  [checks.running, '{n} running'],
  [checks.passed, '{n} passed'],
  [checks.skipped, '{n} skipped'],
] as const).flatMap(([n, words]) => (n ? [t(words, { n })] : [])))

/** The pull request as it stands now, read when its screen opens and when asked. `onRead`: it is there. */
export function usePull(sessionId: string, number: number, onRead?: () => void) {
  const [pull, setPull] = useState<MobileMerge>()
  const [reading, setReading] = useState(true)
  const [failed, setFailed] = useState('')
  const gone = useRef(false)
  const read = async () => {
    setReading(true)
    setFailed('')
    const answer = (await readFromComputer(mobilePullPath(sessionId, number)).catch(() => undefined)) as { pull?: MobileMerge; error?: string } | undefined
    if (gone.current) return
    setReading(false)
    if (!answer?.pull) return setFailed(answer?.error ?? 'The pull request could not be read from the computer.')
    setPull(answer.pull)
    onRead?.()
  }
  useEffect(() => {
    gone.current = false
    void read()
    return () => {
      gone.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { pull, setPull, reading, failed, read, gone }
}

/** What it is, over what can be done with it: its title, where it goes, its newest commit and its checks. */
export function PullHead({ pull, checks = pull.checks }: { pull: MobileMerge; checks?: MobileMerge['checks'] | null }) {
  return (
    <>
      <div>
        {pull.title && <p className="phone-pull-title">{pull.title}</p>}
        <p className="phone-pull-into"><code>{pull.branch}</code> → <code>{pull.base}</code> <span>{t('Newest commit')} <code>{pull.head.slice(0, 7)}</code></span></p>
      </div>
      {checks === 'unread' ? <p>{t('The checks could not be read from GitHub.')}</p> : checks && (
        <p className="phone-pull-checks">
          <b className={checks.failed ? 'fail' : checks.running ? 'pending' : 'pass'} aria-hidden="true">{checks.failed ? '✕' : checks.running ? '●' : '✓'}</b>
          <span>{t('Checks: {summary}', { summary: checksText(checks) })} · {agoText(checks.at, Date.now())}</span>
        </p>
      )}
    </>
  )
}

/** What became of the last press, where it was not done as asked. */
type Said = { why: 'changed' | 'unknown' | 'unanswered' | 'refused'; act: MobilePullAsk['act']; error: string }

export function PhoneMerge(props: { sessionId: string; pull: MobilePull; onChanged: () => void }) {
  const { sessionId, onChanged } = props
  const { number, url } = props.pull
  // Read again, what was not known is seen.
  const { pull, setPull, reading, failed, read, gone } = usePull(sessionId, number, () => setSaid(undefined))
  const [method, setMethod] = useState<MergeMethod>()
  const [sending, setSending] = useState(false)
  const [said, setSaid] = useState<Said>()

  const methods = pull ? [...MERGE_METHODS].filter((m) => pull.methods.includes(m)).sort((a, b) => Number(b === 'merge') - Number(a === 'merge')) : []
  const chosen = method && methods.includes(method) ? method : methods[0]
  const act: MobilePullAsk['act'] | undefined = !pull || pull.blocker === 'closed' ? undefined : pull.autoMerge ? 'auto-off' : !pull.blocker ? 'merge' : pull.auto === 'can' ? 'auto-on' : undefined
  const send = async () => {
    if (!pull || !act || sending || (act !== 'auto-off' && !chosen)) return
    setSending(true)
    setSaid(undefined)
    const done = await askOfPull(sessionId, { act, number, head: pull.head, base: pull.base, login: pull.login, ...(act === 'auto-off' ? {} : { method: chosen }), ...(pull.failing ? { failing: true } : {}) })
    // Also when this screen was left meanwhile: the list under it says how the pull request stands.
    onChanged()
    if (gone.current) return
    if (!done.ok) setSaid({ why: done.why, act, error: done.error })
    else if (done.merged) setPull({ ...pull, merged: true })
    else await read()
    if (!gone.current) setSending(false)
  }

  const leave = (words = 'Cancel') => <button type="button" className="phone-new" disabled={sending} onClick={() => history.back()}>{t(words)}</button>
  const onGitHub = <a className="phone-new" href={url} target="_blank" rel="noreferrer">{t('Open on GitHub')}</a>
  const again = (words: string, first = false) => <button type="button" className={first ? 'phone-start' : 'phone-new'} disabled={reading} onClick={() => void read()}>{reading ? t('Reading…') : t(words)}</button>

  const rest = (): ReactNode => {
    if (!pull) return failed && <><p role="alert">{t(failed)}</p>{again('Try again')}{leave()}</>
    if (pull.merged) return <><p className="phone-pull-checks" role="status"><b className="pass" aria-hidden="true">✓</b><span>{t('Merged into {base}. The branch is kept.', { base: pull.base })}</span></p>{leave('Back to the changes')}</>
    if (said?.why === 'unknown' || said?.why === 'unanswered') return (
      <>
        <p className="phone-pull-said" role="status">
          <b>{t(said.act === 'merge' ? 'It is not known whether it was merged.' : 'It is not known whether auto-merge changed.')}</b><br />
          {t(said.why === 'unanswered' ? 'The computer did not answer. Before you press again, see how it stands on GitHub now.' : 'GitHub did not answer. Before you press again, see how it stands there now.')}
        </p>
        {failed && <p role="alert">{t(failed)}</p>}
        {again('Check how it stands', true)}
        {onGitHub}
      </>
    )
    if (said?.why === 'changed') return (
      <>
        <p className="phone-pull-said" role="alert"><b className="fail">{t(said.act === 'merge' ? 'Not merged.' : 'Auto-merge was not changed.')}</b><br />{t(said.error)}</p>
        {failed && <p role="alert">{t(failed)}</p>}
        {again('Read how it is now')}
        {leave()}
      </>
    )
    const refused = said && <p role="alert">{t(said.error)}</p>
    const button = act && <button type="button" className={act === 'auto-off' ? 'phone-new' : 'phone-start'} disabled={sending || reading || (act !== 'auto-off' && !chosen)} onClick={() => void send()}>
      {sending ? t('Sending…') : act === 'auto-off' ? t('Turn off auto-merge') : act === 'auto-on' ? t('Enable auto-merge') : chosen ? t(METHOD_LABEL[chosen]) : t('Merge')}
    </button>
    const ways = methods.length > 1 && (
      <fieldset disabled={sending}>
        <legend>{t('How to merge')}</legend>
        {methods.map((m) => <label key={m}><input type="radio" name="phone-merge" value={m} checked={chosen === m} onChange={() => setMethod(m)} />{t(METHOD_LABEL[m])}</label>)}
      </fieldset>
    )
    const { checks, login } = pull
    if (act === 'auto-off') return (
      <>
        <p className="phone-pull-said" role="status">
          {t('Auto-merge is on: GitHub will merge it ({method}) once its checks and reviews allow.', { method: t(METHOD_LABEL[pull.autoMerge!.method]) })}
          {pull.autoMerge!.by && <><br /><span className="hint">{t('Turned on by @{login}.', { login: pull.autoMerge!.by })}</span></>}
        </p>
        <p className="hint">{t('This will turn off auto-merge on GitHub as @{login} using gh.', { login })}</p>
        {refused}
        {button}
      </>
    )
    if (pull.blocker) return (
      <>
        <p role="status">{t(BLOCKER_TEXT[pull.blocker])}</p>
        {pull.auto === 'not-allowed' && <p className="hint">{t('This repository does not allow auto-merge. It can be allowed in its settings on GitHub.')}</p>}
        {act === 'auto-on' && (
          <>
            {ways || (chosen && <p className="hint">{t('How: {method} (the only way this repository allows)', { method: t(METHOD_LABEL[chosen]) })}</p>)}
            <p className="hint">{sentences(t('With auto-merge, GitHub merges it by itself once they allow.'), t('Commits pushed after this are merged with it.'))}</p>
            <p className="hint">{t('This will turn on auto-merge on GitHub as @{login} using gh. The branch is kept.', { login })}</p>
          </>
        )}
        {refused}
        {button ?? (pull.blocker === 'checking' ? again('Try again') : onGitHub)}
        {leave()}
      </>
    )
    return (
      <>
        {pull.failing && <p>{t(checks && checks !== 'unread' && checks.running && !checks.failed ? 'Checks are still running. It can still be merged.' : 'A check failed. It can still be merged.')}</p>}
        {pull.behind && <p>{t('Its base branch has moved on since. It can still be merged.')}</p>}
        {ways}
        <p className="hint">{t('This will merge it on GitHub as @{login} using gh. The branch is kept.', { login })}</p>
        {refused}
        {button}
        {leave()}
      </>
    )
  }

  return (
    <Over title={t('Merge pull request #{number}', { number })}>
      <div className="phone-pull">
        {pull && <PullHead pull={pull} checks={pull.merged || (said && said.why !== 'refused') ? null : pull.checks} />}
        {!pull && reading && <p className="hint" role="status">{t('Loading…')}</p>}
        {rest()}
      </div>
    </Over>
  )
}
