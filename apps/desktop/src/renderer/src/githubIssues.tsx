import { useEffect, useId, useRef, useState } from 'react'
import { dateLocale, t } from './i18n'

export function GitHubIssuesDialog({ folder, onClose }: { folder: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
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
    className="modal pr-activity"
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}
  >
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
            <button type="button" className="mini" onClick={() => window.open(issue.url)}>#{issue.number} {issue.title}</button>
            <span>{t(issue.state === 'open' ? 'Issue open' : 'Issue closed')}</span>
            <time dateTime={issue.updatedAt}>{new Date(issue.updatedAt).toLocaleString(dateLocale())}</time>
          </header>
        </li>)}
      </ul> : <p className="hint" role="status">{t('No matching issues.')}</p>}
    </section> : <p className="hint" role="status">{t(result?.error ?? 'Loading…')}</p>}
  </dialog>
}
