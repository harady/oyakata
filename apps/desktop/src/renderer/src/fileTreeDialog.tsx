import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { FolderTextMatch, FolderTextSearch } from '../../shared/api'
import { t } from './i18n'

export type FileTreeAction = 'file' | 'folder' | 'search'
const TITLES = { file: 'New file', folder: 'New folder', search: 'Find in folder' } as const
const CREATE_ERRORS = {
  name: 'Enter a valid file or folder name.',
  exists: 'An entry with this name already exists.',
  unavailable: 'The entry could not be created in this folder.',
  protected: 'This file changes how the agent runs and cannot be created here.',
} as const

export function FileTreeDialog(props: {
  action: FileTreeAction
  folder: string
  sub: string
  onClose: () => void
  onCreated: (path: string) => void
  onFound: (match: FolderTextMatch) => void
}) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<FolderTextSearch>()
  const searching = props.action === 'search'
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!input.trim() || busy) return
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      if (searching) {
        const found = await window.oyakata.searchFolderText(props.folder, props.sub, input)
        if (found) setResult(found)
        else setError(t('This folder could not be searched.'))
      } else {
        const created = await window.oyakata.createFolderEntry(props.folder, props.sub, input, props.action === 'folder')
        if ('error' in created) setError(t(CREATE_ERRORS[created.error]))
        else {
          close()
          props.onCreated(created.path)
        }
      }
    } catch {
      setError(t(searching ? 'This folder could not be searched.' : CREATE_ERRORS.unavailable))
    } finally {
      setBusy(false)
    }
  }
  const label = t(searching ? 'Search text' : 'Name')
  return <dialog
    ref={dialog}
    className="modal file-tree-dialog"
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!busy) close() }}
  >
    <header className="modal-head">
      <h1 id={title}>{t(TITLES[props.action])}</h1>
      <button type="button" className="mini" aria-label={t('Close')} disabled={busy} onClick={close}>×</button>
    </header>
    <p className="hint" title={props.folder}>{props.sub || props.folder}</p>
    <form className="file-tree-form" onSubmit={(event) => void submit(event)}>
      <input autoFocus aria-label={label} placeholder={label} value={input} disabled={busy} maxLength={searching ? 200 : 255}
        onChange={(event) => setInput(event.currentTarget.value)} />
      <button type="submit" className="primary" disabled={busy || !input.trim()}>{t(searching ? 'Search' : 'Create')}</button>
    </form>
    {busy && <p className="hint" role="status">{t('Loading…')}</p>}
    {error && <p className="hint" role="alert">{error}</p>}
    {result && <>
      {result.limited && <p className="hint" role="status">{t('Some files or matches were skipped because of the search limits.')}</p>}
      {result.matches.length ? <ul className="file-search-matches">
        {result.matches.map((match) => <li key={JSON.stringify([match.path, match.line])}>
          <button type="button" onClick={() => { close(); props.onFound(match) }}>
            <strong>{match.relative}:{match.line}</strong><span>{match.preview}</span>
          </button>
        </li>)}
      </ul> : <p className="hint" role="status">{t('No results')}</p>}
    </>}
  </dialog>
}
