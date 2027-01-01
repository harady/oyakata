// An item's question in "Your turn", on the computer and on the phone: the question, what the asker
// added, its choices as buttons (the recommended one marked) and a box for an answer of the
// person's own. The answer is kept on the item first, then given to the session that asked as the
// person's words: `answer` does both, where the page is.

import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ItemAsk } from '@oyakata/core'
import { itemDrafts } from './answerDrafts'
import { t } from './i18n'
import { useSendWithModifierEnter } from './sendKeyChoice'

export type ItemAnswerGiven = { choice: number } | { text: string }
/** Kept on the item, and whether it reached the session that asked; or why it was not kept. */
export type ItemAnswerDone = { ok: true; sent: boolean } | { ok: false; error: string }

/** The words with the web addresses in them as links: what the question points to is read there. */
function linked(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[\x21-\x7e]+)/).map((part, i) => {
    if (i % 2 === 0) return part
    // A full stop or a bracket that ends the sentence is not of the address.
    const address = part.replace(/[.,;:!?'")\]>]+$/, '')
    return <Fragment key={i}><a href={address} target="_blank" rel="noreferrer">{address}</a>{part.slice(address.length)}</Fragment>
  })
}

export function ItemAnswer(props: {
  item: { n: number; ask: Pick<ItemAsk, 'question' | 'detail' | 'choices' | 'recommended'> }
  /** The session that asked is gone: the answer can only be kept. */
  askerGone?: boolean
  answer: (given: ItemAnswerGiven) => Promise<ItemAnswerDone>
  /**
   * The answer is being kept and sent. Keeping it takes the question off the item at once, so the
   * row must be held until `onSettled` (sent or not), or what went wrong would go with it.
   */
  onAnswering: () => void
  onSettled: (sent: boolean) => void
  /** Told as words of the person's own are written. */
  onWriting?: () => void
  autoFocus?: boolean
}) {
  const { item } = props
  const { ask } = item
  // Kept by the question, so that they are there when its row is opened again.
  const draftName = `${item.n} ${ask.question}`
  const [own, setOwn] = useState(() => itemDrafts.get(draftName) ?? '')
  const write = (text: string) => {
    if (text) itemDrafts.set(draftName, text)
    else itemDrafts.delete(draftName)
    setOwn(text)
    props.onWriting?.()
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** Kept on the item: the question is answered, so it cannot be answered again from here. */
  const [kept, setKept] = useState(false)
  const modifierSends = useSendWithModifierEnter()

  const answer = async (given: ItemAnswerGiven) => {
    setBusy(true)
    setError('')
    props.onAnswering()
    let sent = false
    try {
      const done = await props.answer(given).catch((): ItemAnswerDone => ({ ok: false, error: 'The answer could not be sent. Try again.' }))
      if (!done.ok) {
        setError(t(done.error))
        return
      }
      setKept(true)
      itemDrafts.delete(draftName)
      sent = done.sent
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
      {ask.detail && <p className="item-detail">{linked(ask.detail)}</p>}
      <div className="item-choices" role="group" aria-label={t('Choices')}>
        {ask.choices.map((choice, i) => (
          <button key={i} type="button" className={ask.recommended === i ? 'mini item-choice-recommended' : 'mini'} disabled={busy || kept} autoFocus={props.autoFocus && i === (ask.recommended ?? 0)} onClick={() => void answer({ choice: i })}>
            {choice}
            {ask.recommended === i && <span className="item-recommended"> · {t('Recommended')}</span>}
          </button>
        ))}
      </div>
      {/* The same box as a reply to a session in Your turn. */}
      <div className="turn-write item-own">
        <textarea rows={1} value={own} disabled={busy || kept} placeholder={t('Or answer in your own words')} aria-label={t('Answer in your own words')} onChange={(e) => write(e.target.value)} onKeyDown={onKeyDown} />
        <button type="button" className="mini" disabled={busy || kept || !own.trim()} onClick={() => void answer({ text: own })}>{t('Send')}</button>
      </div>
      {props.askerGone && <p className="item-note">{t('The session that asked is gone. Your answer is kept on the item.')}</p>}
      {error && <p className="item-note error" role="alert">{error}</p>}
    </div>
  )
}
