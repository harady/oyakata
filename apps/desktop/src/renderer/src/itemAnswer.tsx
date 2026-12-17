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
  onAnswered: () => void
  autoFocus?: boolean
}) {
  const { item, asker } = props
  const { ask } = item
  const [own, setOwn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modifierSends = useSendWithModifierEnter()

  const answer = async (given: { choice: number } | { text: string }) => {
    setBusy(true)
    setError('')
    try {
      const kept = await window.oyakata.answerItem(item.n, given)
      if (!kept.ok) {
        setError(t(kept.error))
        return
      }
      const sent = asker ? await props.send(asker, kept.message).catch(() => false) : false
      window.oyakata.itemAnswerSent(item.n, sent)
      if (!sent) {
        setError(t('Your answer is kept on the item, but the session that asked could not be reached.'))
        return
      }
      props.onAnswered()
    } finally {
      setBusy(false)
    }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.shiftKey) return
    if (modifierSends !== (e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    if (own.trim() && !busy) void answer({ text: own })
  }

  return (
    <div className="item-answer">
      <p className="item-question">{ask.question}</p>
      {ask.detail && <p className="item-detail">{ask.detail}</p>}
      <div className="item-choices" role="group" aria-label={t('Choices')}>
        {ask.choices.map((choice, i) => (
          <button key={i} type="button" className={ask.recommended === i ? 'primary' : 'mini'} disabled={busy} autoFocus={props.autoFocus && i === (ask.recommended ?? 0)} onClick={() => void answer({ choice: i })}>
            {choice}
            {ask.recommended === i && <span className="item-recommended"> · {t('Recommended')}</span>}
          </button>
        ))}
      </div>
      <div className="item-own">
        <textarea rows={1} value={own} disabled={busy} placeholder={t('Or answer in your own words')} aria-label={t('Answer in your own words')} onChange={(e) => setOwn(e.target.value)} onKeyDown={onKeyDown} />
        <button type="button" className="mini" disabled={busy || !own.trim()} onClick={() => void answer({ text: own })}>{t('Send')}</button>
      </div>
      {!asker && <p className="item-note">{t('The session that asked is gone. Your answer is kept on the item.')}</p>}
      {error && <p className="item-note error" role="alert">{error}</p>}
    </div>
  )
}
