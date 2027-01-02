// A session's folder on the phone's page, to read only: a line above the chat opens its folders and
// files, a file opens as text or a picture. What is shown is the computer's to decide (see
// phoneFiles.ts): secrets and links are not there, and a long file comes from its start. Each screen
// lies over the chat, as the changes do, and the phone's "back" leaves one at a time.

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { mobileFilesPath, type MobileFile, type MobileFolder, type MobileSession } from '@oyakata/core'
import { t } from '../i18n'
import { readFromComputer } from './bridge'
import { Over } from './phoneOver'
import { goTo, placeOf, type Place } from './phonePlace'
import './phoneChanges.css'

const join = (trail: readonly string[], name?: string) => [...trail, ...(name ? [name] : [])].join('/')

/** Asks for one folder, or one file; undefined when the computer did not answer. */
function useRead<T>(path: string, pick: (answer: Record<string, unknown>) => T | undefined, again: number): { value: T | undefined; failed: boolean } {
  const [state, setState] = useState<{ path: string; value: T | undefined; failed: boolean }>({ path, value: undefined, failed: false })
  useEffect(() => {
    let live = true
    void (readFromComputer(path) as Promise<Record<string, unknown> | undefined>).then((answer) => {
      if (!live) return
      const value = answer ? pick(answer) : undefined
      setState({ path, value, failed: value === undefined })
    })
    return () => {
      live = false
    }
    // `pick` is a fixed function of the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, again])
  // What was read for another path is not shown for this one.
  return state.path === path ? state : { value: undefined, failed: false }
}

/** The line above a session's chat that opens its folder. */
export function PhoneFiles(props: { session: MobileSession }) {
  const { id, title, machine } = props.session
  const [open, setOpen] = useState(false)
  const [trail, setTrail] = useState<string[]>([])
  const [file, setFile] = useState<string | null>(null)
  // Where each folder gone into from was, for coming back to it.
  const places = useRef(new Map<string, Place | null>())

  // The phone's "back" leaves the file, then each folder, then the list.
  useEffect(() => {
    if (!open) return
    const back = () => (file !== null ? setFile(null) : trail.length ? setTrail(trail.slice(0, -1)) : setOpen(false))
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [open, trail, file])

  return (
    <>
      <button type="button" className="phone-files-line" onClick={() => {
        history.pushState({ files: id }, '')
        setTrail([])
        setFile(null)
        places.current.clear()
        setOpen(true)
      }}>
        <span>{machine ? t('Files on {machine}', { machine }) : t('Files')}</span>
        <span className="phone-changes-open" aria-hidden="true">›</span>
      </button>
      {open && (
        <Folder sessionId={id} title={title} trail={trail} places={places} inert={file !== null} onFolder={(name) => {
          history.pushState({ files: id, folder: join(trail, name) }, '')
          setTrail([...trail, name])
        }} onFile={(name) => {
          history.pushState({ files: id, file: join(trail, name) }, '')
          setFile(join(trail, name))
        }} />
      )}
      {open && file !== null && <FileView key={file} sessionId={id} path={file} />}
    </>
  )
}

function Folder(props: { sessionId: string; title: string; trail: readonly string[]; places: MutableRefObject<Map<string, Place | null>>; inert: boolean; onFolder: (name: string) => void; onFile: (name: string) => void }) {
  const { sessionId, trail } = props
  const [again, setAgain] = useState(0)
  const path = join(trail)
  const { value: read, failed } = useRead<MobileFolder | 'apart' | null>(mobileFilesPath(sessionId, 'folder', path), (a) => (a.apart === true ? 'apart' : 'folder' in a ? (a.folder as MobileFolder | null) : undefined), again)
  const folder = read === 'apart' ? undefined : read
  const list = useRef<HTMLDivElement>(null)
  // Come back to: once it is read again, it is where it was.
  useLayoutEffect(() => {
    const place = folder && props.places.current.get(path)
    if (!place || !list.current) return
    goTo(list.current, place)
    props.places.current.delete(path)
  }, [path, folder, props.places])
  return (
    <Over title={trail.at(-1) ?? t('Files')} detail={path || props.title} inert={props.inert} right={
      <button type="button" className="phone-new" onClick={() => setAgain((n) => n + 1)}>{t('Refresh')}</button>
    }>
      <div className="phone-files" ref={list}>
        {failed && <p className="phone-note" role="status">{t('The folder could not be read from the computer.')}</p>}
        {read === 'apart' && <p className="phone-note" role="status">{t('That machine is not connected.')}</p>}
        {read === undefined && !failed && <p className="phone-note" role="status">{t('Loading…')}</p>}
        {folder === null && <p className="phone-note">{t('This folder could not be opened.')}</p>}
        {folder && !folder.entries.length && <p className="phone-note">{t('This folder is empty.')}</p>}
        {folder && !!folder.entries.length && (
          <ul>
            {folder.entries.map((entry) => (
              <li key={entry.name} data-place={entry.name}>
                <button type="button" className="phone-file" onClick={() => {
                  if (!entry.folder) return props.onFile(entry.name)
                  props.places.current.set(path, placeOf(list.current!))
                  props.onFolder(entry.name)
                }}>
                  <span className="phone-file-path"><span>{entry.name}</span></span>
                  {entry.folder && <span className="phone-changes-open" aria-hidden="true">›</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {folder?.more && <p className="phone-note">{t('More files are not shown')}</p>}
      </div>
    </Over>
  )
}

function noneWords(why: Extract<MobileFile, { kind: 'none' }>['why']): string {
  if (why === 'hidden') return t('This file is kept from the phone.')
  if (why === 'binary') return t('This file cannot be shown as text.')
  if (why === 'apart') return t('That machine is not connected.')
  if (why === 'unread') return t('The file could not be read from the computer.')
  if (why === 'large') return t('This file is too large to show.')
  return t('This file is not there any more.')
}

function FileView(props: { sessionId: string; path: string }) {
  const [again, setAgain] = useState(0)
  const { value: file, failed } = useRead<MobileFile>(mobileFilesPath(props.sessionId, 'file', props.path), (a) => (a.file as MobileFile | undefined), again)
  const at = props.path.lastIndexOf('/') + 1
  return (
    <Over title={props.path.slice(at)} detail={props.path.slice(0, at)}>
      {failed && (
        <div className="phone-note" role="status">
          <p>{t('The file could not be read from the computer.')}</p>
          <button type="button" className="phone-new" onClick={() => setAgain((n) => n + 1)}>{t('Try again')}</button>
        </div>
      )}
      {file === undefined && !failed && <p className="phone-note" role="status">{t('Loading…')}</p>}
      {file?.kind === 'none' && <p className="phone-note">{noneWords(file.why)}</p>}
      {file?.kind === 'image' && (
        <div className="phone-files">
          <img className="phone-image" src={`data:${file.mime};base64,${file.data}`} alt={props.path} />
        </div>
      )}
      {file?.kind === 'text' && (
        <div className="phone-files">
          {file.cut && <p className="phone-note">{t('Only the start of this file is shown.')}</p>}
          <pre className="phone-text" tabIndex={0}>{file.text}</pre>
        </div>
      )}
    </Over>
  )
}
