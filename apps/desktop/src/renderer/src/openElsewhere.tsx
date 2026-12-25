// Asked before going on with a conversation that another program has open (see claudeOpenElsewhere.ts).
import { useEffect, useId, useRef } from 'react'
import type { PastConversation } from '@oyakata/core'
import { sentences, t } from './i18n'

export function OpenElsewhereDialog(props: { conversation: PastConversation; onClose: () => void; onContinue: (copy: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = (then?: () => void) => {
    dialog.current?.close()
    props.onClose()
    then?.()
  }
  return <dialog ref={dialog} className="modal open-elsewhere" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="modal-head"><h1 id={title}>{t('This conversation is open somewhere else')}</h1></header>
    <p><strong>{props.conversation.title}</strong></p>
    <p>{sentences(t('Another app or a terminal has it open.'), t('To go on with the original, close it there first.'))}</p>
    <div className="open-elsewhere-choice">
      <button type="button" className="primary" autoFocus aria-describedby={title + 'copy'} onClick={() => close(() => props.onContinue(true))}>{t('Continue in a copy')}</button>
      <span id={title + 'copy'}>{t('The copy has everything said so far, and the original stays as it is.')}</span>
    </div>
    <div className="open-elsewhere-choice">
      <button type="button" aria-describedby={title + 'anyway'} onClick={() => close(() => props.onContinue(false))}>{t('Continue anyway')}</button>
      <span id={title + 'anyway'}>{t('Both write to the same conversation, and messages from one of them can go missing.')}</span>
    </div>
    <footer>
      <button type="button" onClick={() => close()}>{t('Cancel')}</button>
    </footer>
  </dialog>
}
