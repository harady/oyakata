import { useEffect, useId, useRef, useState } from 'react'
import type { PastTurn } from '@oyakata/core'
import { t } from './i18n'

/**
 * A subagent's own conversation, to read (only that): what the session's agent asked it and what it
 * answered, the latest of it. Opened from the subagent's row under its session in the sidebar.
 */
export function SubagentDialog(props: { sessionId: string; agentId: string; title: string; done: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  // undefined: still reading; null: it cannot be read.
  const [turns, setTurns] = useState<PastTurn[] | null>()
  useEffect(() => {
    let live = true
    dialog.current?.showModal()
    void window.oyakata.agentChildTurns(props.sessionId, props.agentId).then(
      (list) => { if (live) setTurns(list) },
      () => { if (live) setTurns(null) },
    )
    return () => { live = false }
  }, [props.sessionId, props.agentId])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  return (
    <dialog ref={dialog} className="modal history-transcript subagent-dialog" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); close() }}>
      <header className="modal-head">
        <h1 id={heading}>{props.title}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} autoFocus onClick={close}>×</button>
      </header>
      {turns ? <>
        {!props.done && <p className="history-note">{t('Still working: this is what it has done so far.')}</p>}
        {turns.length === 0 && <p className="history-note">{t('Nothing to show yet.')}</p>}
        <div className="subagent-turns" tabIndex={0}>
          {turns.map((turn, i) => (
            <section key={i} className={`subagent-turn ${turn.who}`}>
              <h2>{turn.who === 'user' ? t('Asked') : t('Replied')}</h2>
              <p>{turn.text}</p>
            </section>
          ))}
        </div>
      </> : <p role="status" className="history-note">{t(turns === null ? 'The conversation could not be read.' : 'Reading…')}</p>}
    </dialog>
  )
}
