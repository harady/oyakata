import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { referenceToken } from '@oyakata/core'
import type { GitHubIssue } from '../../shared/api'
import { IssueText } from './chatMarkdown'
import { dateLocale, t } from './i18n'

function IssueBody({ folder, url }: { folder: string; url: string }) {
  const [reply, setReply] = useState<Awaited<ReturnType<typeof window.oyakata.githubIssueBody>>>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    void window.oyakata.githubIssueBody(folder, url).then(
      (value) => { if (live) setReply(value) },
      () => { if (live) setReply({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [folder, url, attempt])
  if (!reply) return <p role="status">{t('Loading…')}</p>
  if (!reply.ok) return <p role="alert">{t(reply.error)} <button className="mini" onClick={() => { setReply(undefined); retry(attempt + 1) }}>{t('Retry')}</button></p>
  return reply.body.trim() ? <IssueText text={reply.body} /> : <p className="hint">{t('No issue description.')}</p>
}

export function GitHubIssuesDialog({ folder, onClose, onStart }: { folder: string; onClose: () => void; onStart: (token: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, select] = useState<GitHubIssue>()
  const from = useRef<{ number: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = dialog.current
    if (!el || selected || !from.current) return
    el.scrollTop = from.current.top
    el.querySelector<HTMLButtonElement>('[data-issue="' + from.current.number + '"]')?.focus({ preventScroll: true })
    from.current = null
  }, [selected])
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.githubIssues>>>()
  useEffect(() => {
    let live = true
    void window.oyakata.githubIssues(folder).then(
      (value) => { if (live) setResult(value) },
      () => { if (live) setResult({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [folder])
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const term = query.trim().toLowerCase()
  const filtered = result?.ok ? result.issues.filter((issue) =>
    (scope === 'all' || scope === issue.state) && (!term || `#${issue.number} ${issue.title}`.toLowerCase().includes(term))) : []
  return <dialog
    ref={dialog}
    className={selected ? 'modal pr-activity github-issue' : 'modal pr-activity'}
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (selected) select(undefined); else close() }}
  >
    {selected ? <>
      <header className="modal-head">
        <button className="mini" autoFocus onClick={() => select(undefined)}>← {t('Issues')}</button>
        <h1 id={title}>{selected.url.split('/').slice(3, 5).join('/')} <span>#{selected.number}</span></h1>
        <button className="mini" onClick={() => window.open(selected.url)}>{t('Open on GitHub')}</button>
        <button className="mini" aria-label={t('Close')} onClick={close}>×</button>
      </header>
      <section tabIndex={0}>
        <div className="github-issue-title"><strong>{selected.title}</strong><span>{t(selected.state === 'open' ? 'Issue open' : 'Issue closed')}</span></div>
        <IssueBody folder={folder} url={selected.url} />
      </section>
      <footer>
        <button className="primary" onClick={() => {
          close()
          onStart(referenceToken({ ...selected, kind: 'issue' }))
        }}>{t('Start session')}</button>
      </footer>
    </> : <>
    <header className="modal-head">
      <h1 id={title}>{t('GitHub issues')}</h1>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close} autoFocus>×</button>
    </header>
    {result?.ok ? <section className="pr-activity-section">
      <div className="github-issue-filters">
        <input aria-label={t('Find issues')} placeholder={t('Find issues')} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        <select aria-label={t('Issue state')} value={scope} onChange={(event) => setScope(event.currentTarget.value)}>
          <option value="all">{t('All issues')}</option>
          <option value="open">{t('Open issues')}</option>
          <option value="closed">{t('Closed issues')}</option>
        </select>
      </div>
      {filtered.length ? <ul>
        {filtered.map((issue) => <li key={issue.number}>
          <header>
            <button type="button" className="mini" data-issue={issue.number} onClick={() => {
              from.current = { number: issue.number, top: dialog.current?.scrollTop ?? 0 }
              select(issue)
            }}>#{issue.number} {issue.title}</button>
            <span>{t(issue.state === 'open' ? 'Issue open' : 'Issue closed')}</span>
            <time dateTime={issue.updatedAt}>{new Date(issue.updatedAt).toLocaleString(dateLocale())}</time>
          </header>
        </li>)}
      </ul> : <p className="hint" role="status">{t('No matching issues.')}</p>}
    </section> : <p className="hint" role="status">{t(result?.error ?? 'Loading…')}</p>}
    </>}
  </dialog>
}
