// An archived session, opened to be read: its conversation as it was left, in a window of its own.
// Opening it does not bring it back (that is the Unarchive button) and does not start its agent, so
// nothing can be sent to it until it is back.

import { useEffect, useId, useRef, useState } from 'react'
import { reduceChat, type ChatItem, type Session } from '@oyakata/core'
import { MessageText } from './chatMarkdown'
import { t } from './i18n'

/** How many of the latest messages are shown; an older part stays in the agent's own file. */
const SHOWN = 60

export function ArchivedView(props: { session: Session; onUnarchive: () => void; onClose: () => void }) {
  const { session } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [items, setItems] = useState<ChatItem[] | null>()
  useEffect(() => {
    let live = true
    dialog.current?.showModal()
    const read = session.vendorSessionId
      ? window.oyakata.readConversation(session.vendor, session.vendorSessionId).then((r) => reduceChat([], r.entries))
      : Promise.resolve<ChatItem[]>([])
    void read.then(
      (all) => live && setItems(all.filter((item) => item.kind === 'user' || item.kind === 'text')),
      () => live && setItems(null),
    )
    return () => {
      live = false
    }
  }, [session.vendor, session.vendorSessionId])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  const older = items ? Math.max(0, items.length - SHOWN) : 0
  return (
    <dialog ref={dialog} className="modal archived-view" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); close() }}>
      <header className="modal-head">
        <h1 id={title}>{t('Archived: {title}', { title: session.title })}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close}>×</button>
      </header>
      <p className="history-note">{t('It stays archived and its agent is not started. Unarchive it to send a message.')}</p>
      <div className="archived-items">
        {items === undefined ? (
          <p role="status" className="history-note">{t('Reading…')}</p>
        ) : items === null ? (
          <p role="status" className="history-note">{t('The conversation could not be read.')}</p>
        ) : items.length === 0 ? (
          <p role="status" className="history-note">{t('There is nothing to read in this conversation.')}</p>
        ) : (
          <>
            {older > 0 && <p className="history-note">{t('Showing the latest part of this conversation.')}</p>}
            {items.slice(older).map((item) =>
              item.kind === 'user' ? (
                <div key={item.id} className="archived-user">{item.text}</div>
              ) : item.kind === 'text' ? (
                <MessageText key={item.id} text={item.text} />
              ) : null,
            )}
          </>
        )}
      </div>
      <footer className="archived-actions">
        <button type="button" className="primary" onClick={() => { props.onUnarchive(); close() }}>{t('Unarchive')}</button>
        <button type="button" onClick={close}>{t('Close')}</button>
      </footer>
    </dialog>
  )
}
