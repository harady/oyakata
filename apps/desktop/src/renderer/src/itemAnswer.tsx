// An item's question in "Your turn": the question, what the asker added, its choices as buttons
// (the recommended one marked) and a box for an answer of the person's own. The answer is kept on
// the item first (by the main process), then given to the session that asked as the person's words.

import { useState, type KeyboardEvent } from 'react'
import type { Item, ItemAsk, Session } from '@oyakata/core'
import { t } from './i18n'
import { useSendWithModifierEnter } from './sendKeyChoice'

export function ItemAnswer(props: {
  item: Item & { ask: ItemAsk }
  /** The session that asked, while it is there. */
  asker?: Session
  /** Gives the answer to the asking session; whether it went. */
  send: (session: Session, text: string) => Promise<boolean>
  /**
   * The answer is being kept and sent. Keeping it takes the question off the item at once, so the
   * row must be held until `onSettled` (sent or not), or what went wrong would go with it.
   */
  onAnswering: () => void
  onSettled: (sent: boolean) => void
  autoFocus?: boolean
}) {
  const { item, asker } = props
  const { ask } = item
  const [own, setOwn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** Kept on the item: the question is answered, so it cannot be answered again from here. */
  const [kept, setKept] = useState(false)
  const modifierSends = useSendWithModifierEnter()

  const answer = async (given: { choice: number } | { text: string }) => {
    setBusy(true)
    setError('')
    props.onAnswering()
    let sent = false
    try {
      const answered = await window.oyakata.answerItem(item.n, given)
      if (!answered.ok) {
        setError(t(answered.error))
        return
      }
      setKept(true)
      sent = asker ? await props.send(asker, answered.message).catch(() => false) : false
      window.oyakata.itemAnswerSent(item.n, sent)
      if (!sent) setError(t('Your answer is kept on the item, but the session that asked could not be reached.'))
    } finally {
      setBusy(false)
      props.onSettled(sent)
    }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.shiftKey) return
    if (modifierSends !== (e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    if (own.trim() && !busy && !kept) void answer({ text: own })
  }

  return (
    <div className="item-answer">
      <p className="item-question">{ask.question}</p>
      {ask.detail && <p className="item-detail">{ask.detail}</p>}
      <div className="item-choices" role="group" aria-label={t('Choices')}>
        {ask.choices.map((choice, i) => (
          <button key={i} type="button" className={ask.recommended === i ? 'primary' : 'mini'} disabled={busy || kept} autoFocus={props.autoFocus && i === (ask.recommended ?? 0)} onClick={() => void answer({ choice: i })}>
            {choice}
            {ask.recommended === i && <span className="item-recommended"> · {t('Recommended')}</span>}
          </button>
        ))}
      </div>
      {/* The same box as a reply to a session in Your turn. */}
      <div className="turn-write item-own">
        <textarea rows={1} value={own} disabled={busy || kept} placeholder={t('Or answer in your own words')} aria-label={t('Answer in your own words')} onChange={(e) => setOwn(e.target.value)} onKeyDown={onKeyDown} />
        <button type="button" className="mini" disabled={busy || kept || !own.trim()} onClick={() => void answer({ text: own })}>{t('Send')}</button>
      </div>
      {!asker && <p className="item-note">{t('The session that asked is gone. Your answer is kept on the item.')}</p>}
      {error && <p className="item-note error" role="alert">{error}</p>}
    </div>
  )
}
