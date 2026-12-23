// Another computer of the person's in a tab: the page its Oyakata serves for a phone. This is the
// dialog that opens one (from a link copied there, or from those opened before) and what its tab
// shows. The page itself lives in the browser's layer (see browser.tsx), in a session of its own
// that the main process holds to that computer's address.

import { useEffect, useId, useRef, useState } from 'react'
import { otherComputerOrigin, readComputerLink, type OtherComputer } from '@oyakata/core'
import { BrowserSlot, guestIdOf, stepPageZoom } from './browser'
import { moveFocusArea } from './focusAreas'
import { t } from './i18n'

export function OtherComputerDialog(props: {
  computers: readonly OtherComputer[]
  /** `link` pairs with it first; without one, it was paired before. */
  onOpen: (id: string, link?: string) => void
  /** Whether what it kept here is gone; if not, it stays in the list. */
  onForget: (id: string) => Promise<boolean>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [text, setText] = useState('')
  const [kept, setKept] = useState<string | null>(null)
  const found = readComputerLink(text)
  const forget = async (c: OtherComputer) => {
    setKept(null)
    if (!(await props.onForget(c.id))) setKept(c.name)
  }
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="modal other-computer" aria-labelledby={title} onCancel={(event) => {
      event.preventDefault()
      props.onClose()
    }}>
      <header className="modal-head"><h1 id={title}>{t('Open another computer')}</h1></header>
      <p className="hint">{t('See and answer the sessions in the Oyakata of another computer of yours. They keep running there.')}</p>
      {props.computers.length > 0 && (
        <ul className="other-computers">
          {props.computers.map((c) => (
            <li key={c.id}>
              <button type="button" className="other-computer-open" onClick={() => props.onOpen(c.id)}>
                <span>{c.name}</span>
                <small>{otherComputerOrigin(c.id)}</small>
              </button>
              <button type="button" className="mini" aria-label={t('Forget {name}', { name: c.name })} onClick={() => {
                if (confirm(t('Forget {name}? Its tab closes, and opening it again needs a new link. To end this computer’s access for good, choose Remove in Settings → Phone on {name} too.', { name: c.name }))) void forget(c)
              }}>{t('Forget')}</button>
            </li>
          ))}
        </ul>
      )}
      {kept !== null && <p className="other-computer-wrong" role="alert">{t('What {name} kept on this computer, its key included, could not be removed. Try again. If it still fails, choose Remove in Settings → Phone on {name}.', { name: kept })}</p>}
      <form onSubmit={(event) => {
        event.preventDefault()
        if (found) props.onOpen(found.id, found.link)
      }}>
        <label>{t('Link from the other computer')}
          <input type="text" autoFocus={props.computers.length === 0} autoComplete="off" spellCheck={false} placeholder="https://" value={text} onChange={(event) => setText(event.currentTarget.value)} />
        </label>
        <p className="hint">{t('On that computer, open Settings → Phone, show a pairing code and choose Copy link.')}</p>
        {found && (
          <div className="other-computer-asks" role="status">
            <p>{t('This link opens:')} <strong>{found.origin}</strong></p>
            <p>{t('Connect only if it is your own computer and you copied the link there yourself.')}</p>
          </div>
        )}
        {!found && text.trim() && <p className="other-computer-wrong" role="alert">{t('This is not a link from Settings → Phone. It starts with https:// and has a pairing code at its end.')}</p>}
        <footer>
          <button type="button" onClick={props.onClose}>{t('Cancel')}</button>
          <button type="submit" className="primary" disabled={!found}>{t('Connect')}</button>
        </footer>
      </form>
    </dialog>
  )
}

/** What the tab shows: the page alone, with none of the browser's tools. */
export function OtherComputerPage(props: { pageId: string }) {
  const { pageId } = props
  // A key pressed in the page reaches the app only through the main process.
  useEffect(() => window.oyakata.onBrowserShortcut((guestId, action) => {
    if (guestId !== guestIdOf(pageId)) return
    if (action === 'zoom-in') stepPageZoom(pageId, 1)
    else if (action === 'zoom-out') stepPageZoom(pageId, -1)
    else if (action === 'zoom-reset') stepPageZoom(pageId, null)
    else if (action === 'area-next' || action === 'area-previous') moveFocusArea(action === 'area-next' ? 1 : -1)
  }), [pageId])
  return <div className="web-body"><BrowserSlot pageId={pageId} /></div>
}
