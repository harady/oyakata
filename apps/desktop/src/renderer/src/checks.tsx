// A session's pull request's checks (CI), beside its number in the sidebar: a mark (passed,
// failing, running) that opens their list, with a way to ask the session's agent to fix the
// failing ones. Asking only puts the message in the session's box: the person reads it and sends it.

import { useEffect, useId, useRef, useState } from 'react'
import { checksMark, failingChecks, type CheckState, type PullRequest, type PullRequestActivityRow, type PullRequestCheck } from '@oyakata/core'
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

/** Read-only reviews and conversation comments, fetched when this dialog is opened. */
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
    onKeyDown={(event) => {
      // Close is the only tab stop. Keep both directions there instead of leaving the document.
      if (event.key !== 'Tab') return
      event.preventDefault()
      closeButton.current?.focus()
    }}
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
export function ChecksMark(props: { pr: PullRequest; checks: readonly PullRequestCheck[] | undefined; onFix: () => Promise<string | null> }) {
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
      {at && <ChecksList pr={pr} checks={checks} at={at} onFix={props.onFix} onClose={() => setAt(null)} />}
    </>
  )
}

/** The list of a pull request's checks (failing and running first), each opening its page; and fixing the failing ones. */
function ChecksList(props: { pr: PullRequest; checks: readonly PullRequestCheck[]; at: { left: number; top: number }; onFix: () => Promise<string | null>; onClose: () => void }) {
  const { pr, checks, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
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
          </li>
        ))}
      </ul>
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
