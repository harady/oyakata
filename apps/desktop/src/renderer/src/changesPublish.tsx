import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { commandKey } from '@oyakata/core'
import type { ChangesPublishState, PublishResult, PullRequestDraft } from '../../shared/api'
import { t } from './i18n'

type PublishAction = 'commit' | 'push' | 'pr'
const TEXT = {
  commit: { open: 'Commit…', title: 'Commit staged changes', submit: 'Commit', done: 'Commit created.' },
  push: { open: 'Push…', title: 'Push branch to origin', submit: 'Push to origin', done: 'Branch pushed to origin.' },
  pr: { open: 'Create pull request…', title: 'Create pull request', submit: 'Create pull request', done: 'Pull request created.' },
} as const

export function ChangesPublish({ folder, disabled, onChanged, draftSessionId }: { folder: string; disabled: boolean; onChanged: () => void; draftSessionId?: string }) {
  const [action, setAction] = useState<PublishAction>()
  const [done, setDone] = useState<{ action: PublishAction; url?: string }>()
  const controls = useRef<HTMLDivElement>(null)
  const close = () => {
    const button = action && controls.current?.querySelector<HTMLButtonElement>(`[data-publish-action="${action}"]`)
    setAction(undefined)
    requestAnimationFrame(() => { if (button) button.focus() })
  }
  return <>
    <div ref={controls} className="changes-publish-actions">
      {(['commit', 'push', 'pr'] as const).map((entry) => (
        <button key={entry} data-publish-action={entry} type="button" className="mini" disabled={disabled}
          onClick={() => { setDone(undefined); setAction(entry) }}>{t(TEXT[entry].open)}</button>
      ))}
    </div>
    {done && <div className="changes-publish-status" role="status">
      <span>{t(TEXT[done.action].done)}</span>
      {done.url && <button type="button" className="mini" onClick={() => window.open(done.url)}>{t('Open the pull request')}</button>}
    </div>}
    {action && <PublishDialog folder={folder} action={action} draftSessionId={draftSessionId} onClose={close} onDone={(result) => {
      setDone({ action, url: result.url })
      close()
      onChanged()
    }} />}
  </>
}

function PublishDialog({ folder, action, draftSessionId, onClose, onDone }: {
  folder: string
  action: PublishAction
  draftSessionId?: string
  onClose: () => void
  onDone: (result: Extract<PublishResult, { ok: true }>) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [state, setState] = useState<ChangesPublishState>()
  const [draft, setDraft] = useState<PullRequestDraft>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
    let live = true
    const load = async () => {
      try {
        const current = await window.oyakata.changesPublishState(folder)
        if (!live) return
        if (!current) {
          setError('Open a local Git branch to use these actions.')
          return
        }
        setState(current)
        if (action === 'pr') {
          if (!current.github) {
            setError('Origin must point to a repository on GitHub.')
            return
          }
          const prepared = await window.oyakata.previewChangesPullRequest(folder, current.revision)
          if (!live) return
          if (prepared.ok) setDraft(prepared.draft)
          else setError(prepared.error)
        } else if (action === 'push' && !current.origin) {
          setError('Set one push destination for origin first.')
        } else if (action === 'commit' && !current.commitRevision) {
          setError(current.staged.length ? 'Finish the current Git operation before committing.' : 'Stage the changes you want to commit first.')
        }
      } catch {
        if (live) setError('The Git operation failed.')
      }
    }
    void load()
    return () => { live = false }
  }, [folder, action])
  const canSubmit = state && (action === 'commit' ? !!state.commitRevision && !!message.trim()
    : action === 'push' ? !!state.origin : !!draft?.title.trim())
  const [drafting, setDrafting] = useState(false)
  // The draft is text to read and change: it fills the fields, and nothing is committed or posted by it.
  const writeDraft = async () => {
    if (busy || drafting || !draftSessionId || !state) return
    const revision = action === 'commit' ? state.commitRevision : state.revision
    if (!revision || (action === 'pr' && !draft)) return
    setError('')
    setDetail('')
    setDrafting(true)
    try {
      const result = await window.oyakata.draftChangesText(folder, revision, action === 'commit' ? 'commit' : 'pr', draftSessionId, draft?.base)
      if (!result.ok) setError(result.error)
      else if (action === 'commit' && result.message) setMessage(result.message)
      else if (action === 'pr' && draft && result.title) setDraft({ ...draft, title: result.title, body: result.body ?? '' })
    } catch {
      setError('A draft could not be written.')
    } finally {
      setDrafting(false)
    }
  }
  const draftButton = draftSessionId && (action === 'commit' || action === 'pr')
    ? <button type="button" className="mini" disabled={busy || drafting} onClick={() => void writeDraft()}>
      {t(drafting ? 'Writing a draft…' : 'Write a draft')}
    </button>
    : null
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || !state || !canSubmit) return
    setError('')
    setDetail('')
    setBusy(true)
    try {
      const result = action === 'commit' && state.commitRevision ? await window.oyakata.commitStagedChanges(folder, state.commitRevision, message)
        : action === 'push' ? await window.oyakata.pushChangesBranch(folder, state.revision)
        : draft ? await window.oyakata.publishChangesPullRequest(folder, state.revision, draft) : null
      if (result?.ok) onDone(result)
      else {
        setError(result?.error ?? 'The Git operation failed.')
        setDetail((result && 'detail' in result && result.detail) || '')
      }
    } catch {
      setError('The Git operation failed.')
    } finally {
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="modal changes-publish-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={(event) => void submit(event)}>
      <header className="modal-head">
        <h1 id={title}>{t(TEXT[action].title)}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={onClose} disabled={busy}>×</button>
      </header>
      {!state && !error && <p role="status">{t('Loading…')}</p>}
      {state && action === 'commit' && state.commitRevision && <>
        <p>{t('Staged changes on {branch}', { branch: state.branch })}</p>
        <ul className="changes-publish-files">{state.staged.map((path) => <li key={path}>{path}</li>)}</ul>
        {draftButton}
        <label>{t('Commit message')}
          <textarea autoFocus rows={4} maxLength={16000} value={message} disabled={busy || drafting}
            onChange={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && commandKey(event) && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
        </label>
      </>}
      {state && action === 'push' && state.origin && <p>{t('Push {branch} to origin at {origin}?', { branch: state.branch, origin: state.origin })}</p>}
      {state && action === 'pr' && !draft && !error && <p role="status">{t('Reading the GitHub account…')}</p>}
      {state && action === 'pr' && draft && <>
        <p>{t('This will be posted to GitHub as @{login} using gh.', { login: draft.login })}</p>
        <p>{t('From {branch} into {base} in {repository}', { branch: state.branch, base: draft.base, repository: state.github ?? '' })}</p>
        {draftButton}
        <label>{t('Pull request title')}
          <input autoFocus value={draft.title} disabled={busy || drafting} maxLength={256}
            onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })} />
        </label>
        <label>{t('Pull request description')}
          <textarea rows={6} value={draft.body} disabled={busy || drafting} maxLength={65000}
            onChange={(event) => setDraft({ ...draft, body: event.currentTarget.value })} />
        </label>
      </>}
      {error && <div className="changes-publish-error" role="alert">
        <p>{t(error)}</p>
        {detail && <pre>{detail}</pre>}
      </div>}
      <footer className="changes-publish-actions">
        <button type="button" className="mini" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
        <button type="submit" className="primary" disabled={!canSubmit || busy || drafting}>{t(busy ? 'Working…' : TEXT[action].submit)}</button>
      </footer>
    </form>
  </dialog>
}
