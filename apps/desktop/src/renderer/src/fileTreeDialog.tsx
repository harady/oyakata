import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { FolderTextMatch, FolderTextSearch } from '../../shared/api'
import { t } from './i18n'

export type FileTreeAction = 'file' | 'folder' | 'search' | 'rename' | 'delete'
const TITLES = { file: 'New file', folder: 'New folder', search: 'Find in folder', rename: 'Rename', delete: 'Move to trash' } as const
const RENAME_ERRORS = {
  name: 'Enter a valid file or folder name.',
  exists: 'An entry with this name already exists.',
  unavailable: 'The entry could not be renamed.',
  protected: 'This file changes how the agent runs and cannot be given this name.',
} as const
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
  /** Rename and move to the trash: the entry, its path from the folder's top and its name. */
  target?: { path: string; name: string; folder: boolean }
  onClose: () => void
  onCreated: (path: string) => void
  onRenamed: (from: string, to: string) => void
  onTrashed: (path: string) => void
  onFound: (match: FolderTextMatch) => void
}) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [input, setInput] = useState(props.action === 'rename' ? props.target?.name ?? '' : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<FolderTextSearch>()
  const searching = props.action === 'search'
  const trashing = props.action === 'delete'
  const renaming = props.action === 'rename'
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    // The name without its extension is selected (a folder's whole name), as the file managers do.
    // Done here: the box takes focus as the dialog opens, which React's onFocus does not see.
    const el = box.current
    if (props.action === 'rename' && el) {
      const name = props.target?.name ?? ''
      const dot = name.lastIndexOf('.')
      el.focus()
      el.setSelectionRange(0, dot > 0 && !props.target?.folder ? dot : name.length)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if ((!trashing && !input.trim()) || busy) return
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      if (searching) {
        const found = await window.oyakata.searchFolderText(props.folder, props.sub, input)
        if (found) setResult(found)
        else setError(t('This folder could not be searched.'))
      } else if (trashing || renaming) {
        const target = props.target
        if (!target) throw new Error('no target')
        if (trashing) {
          if (await window.oyakata.trashFolderEntry(props.folder, target.path)) {
            close()
            props.onTrashed(target.path)
          } else setError(t('The entry could not be moved to the trash.'))
        } else {
          const renamed = await window.oyakata.renameFolderEntry(props.folder, target.path, input)
          if ('error' in renamed) setError(t(RENAME_ERRORS[renamed.error]))
          else {
            close()
            props.onRenamed(target.path, renamed.path)
          }
        }
      } else {
        const created = await window.oyakata.createFolderEntry(props.folder, props.sub, input, props.action === 'folder')
        if ('error' in created) setError(t(CREATE_ERRORS[created.error]))
        else {
          close()
          props.onCreated(created.path)
        }
      }
    } catch {
      setError(t(searching ? 'This folder could not be searched.' : trashing ? 'The entry could not be moved to the trash.' : renaming ? RENAME_ERRORS.unavailable : CREATE_ERRORS.unavailable))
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
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} disabled={busy} onClick={close}>×</button>
    </header>
    <p className="hint" title={props.folder}>{props.sub || props.folder}</p>
    <form className="file-tree-form" onSubmit={(event) => void submit(event)}>
      {trashing ? <>
        <p>{t(props.target?.folder ? 'Move the folder “{name}” and everything in it to the trash?' : 'Move “{name}” to the trash?', { name: props.target?.name ?? '' })}</p>
        <button type="submit" className="primary" autoFocus disabled={busy}>{t('Move to trash')}</button>
      </> : <>
        <input ref={box} autoFocus aria-label={label} placeholder={label} value={input} disabled={busy} maxLength={searching ? 200 : 255}
          onChange={(event) => setInput(event.currentTarget.value)} />
        <button type="submit" className="primary" disabled={busy || !input.trim()}>{t(searching ? 'Search' : renaming ? 'Rename' : 'Create')}</button>
      </>}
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
