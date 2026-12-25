import { useEffect, useState } from 'react'
import type { EditablePullRequest } from '../../shared/api'
import { t } from './i18n'
import { OthersWords } from './othersWords'
import { PullRequestFields } from './pullRequestFields'

export type EditState = 'reading' | 'editing' | 'dirty' | 'saving'

export function canLeaveEdit(state: EditState) {
  return state !== 'saving' && (state !== 'dirty' || confirm(t('Discard your changes to the title and description?')))
}

export function PullRequestDescription({ root, number, initial, description, onTitle, onState, reviewSending }: {
  root: string; number: number; initial?: EditablePullRequest; description?: string
  reviewSending: boolean
  onTitle: (title: string) => void; onState: (state: EditState) => void
}) {
  const [before, setBefore] = useState(initial)
  const [draft, setDraft] = useState<{ title: string; body: string }>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (before) onTitle(before.title)
  }, [before, onTitle])
  if (!before) return description ? <OthersWords className="pr-words pr-description" text={description} /> : null
  const dirty = (next: typeof draft) => !!next && (next.title !== before.title || next.body !== before.body)
  const update = (next?: typeof draft) => {
    setDraft(next)
    setCopied(false)
    setSaved(false)
    onState(!next ? 'reading' : dirty(next) ? 'dirty' : 'editing')
  }
  const reset = (latest?: EditablePullRequest) => {
    if (latest) {
      setBefore(latest)
    }
    setProblem('')
    setConflict(false)
    update()
  }
  const send = async (reload: boolean) => {
    if (!draft || busy || (reload && !canLeaveEdit(dirty(draft) ? 'dirty' : 'editing'))) return
    setBusy(true)
    onState('saving')
    let finished = false
    try {
      if (reload) {
        const read = await window.oyakata.pullRequestActivity(root, number)
        if (read.ok && read.edit?.id === before.id && read.edit.url === before.url) {
          reset(read.edit)
          finished = true
        } else setProblem(read.ok ? 'You can no longer edit this pull request with this account.' : read.error)
      } else {
        const result = await window.oyakata.editPullRequest(root, number, before, draft.title, draft.body)
        if (result.ok) {
          reset(result.edit)
          setSaved(true)
          finished = true
        } else {
          setProblem(result.error)
          setConflict(!!result.conflict)
        }
      }
    } catch {
      setProblem(reload ? 'The GitHub request failed.' : 'Could not confirm the save. Check the pull request before trying again.')
    } finally {
      setBusy(false)
      if (!finished) onState(dirty(draft) ? 'dirty' : 'editing')
    }
  }
  return <section className="pr-description-edit">
    <div className="pr-description-actions">
      <h2>{t('Description')}</h2>
      {!draft && <button type="button" className="mini" disabled={reviewSending} onClick={() => update({ title: before.title, body: before.body })}>{t('Edit')}</button>}
    </div>
    {draft ? <>
      <PullRequestFields value={draft} disabled={busy} onChange={update} />
      {problem && <div role="alert">
        {t(problem)}
        {conflict && <p>{t('Copy your draft before loading the latest version.')}</p>}
        <div className="pr-description-actions">
          <button className="mini" type="button" disabled={busy} onClick={() => {
            window.oyakata.copyText(draft.title + '\n\n' + draft.body)
            setCopied(true)
          }}>{t(copied ? 'Copied' : 'Copy draft')}</button>
          <button className="mini" type="button" disabled={busy} onClick={() => void send(true)}>{t('Load latest version')}</button>
        </div>
      </div>}
      <div className="pr-description-actions">
        <small>{t('Save to GitHub as @{login}.', { login: before.login })}</small>
        <button type="button" className="mini" disabled={busy} onClick={() => {
          if (canLeaveEdit(dirty(draft) ? 'dirty' : 'editing')) reset()
        }}>{t('Cancel')}</button>
        <button type="button" className="primary" disabled={busy || conflict || !dirty(draft) || !draft.title.trim()} onClick={() => void send(false)}>{t('Save')}</button>
      </div>
    </> : <>
      {saved && <p role="status">{t('Saved to GitHub.')}</p>}
      {before.body && <OthersWords className="pr-words pr-description" text={before.body} />}
    </>}
  </section>
}
