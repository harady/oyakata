// Two questions about items in "Your turn", as the computer (yourTurn.tsx) and the phone
// (mobile/phoneItems.tsx) ask them: what comes after an item that ended, and whether one whose pull
// requests were merged is done. Each side says how its answers are kept.

import { useState } from 'react'
import { t } from './i18n'

/** Why an answer was not kept, null once it is, or undefined when the person said no to what it asked them: all stays as it is. */
export type Settled = string | null | undefined

/** The keyboard stays in the box on the computer when the button pressed goes. */
const focusBox = (e: { currentTarget: HTMLElement }) => e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()

/** The items to come after one that ended, each to start or leave for later. */
export function NextItems<I extends { n: number; title: string }>(props: { items: readonly I[]; canceled: boolean; disabled?: boolean; full: (item: I) => boolean; onStart: (item: I) => void; later: (n: number) => Promise<Settled> }) {
  const [error, setError] = useState('')
  return (
    <>
      <ul className="turn-next" aria-label={t('What comes next')}>
        {props.items.map((item) => {
          const full = props.full(item)
          return (
            <li key={item.n}>
              <span className="turn-next-title">{t(props.canceled ? 'Was to come next: #{n} {title}' : 'Next: #{n} {title}', { n: item.n, title: item.title })}</span>
              <button type="button" className="mini" disabled={props.disabled} onClick={(e) => {
                focusBox(e)
                void props.later(item.n).then((why) => setError(why ? t(why) : ''))
              }}>{t('Later')}</button>
              <button type="button" className="primary" disabled={props.disabled || full} title={full ? t('This item has as many links as it can hold.') : undefined} onClick={() => props.onStart(item)}>{t('Start now')}</button>
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="turn-merged item-note error">{error}</p>}
    </>
  )
}

/** Whether an item whose pull requests were merged is done by that, or there is more to do. */
export function MergedQuestion(props: { pullRequests: readonly { number: number; title?: string }[]; disabled?: boolean; notYet: () => Promise<Settled>; done: () => Promise<Settled>; onSettled: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const settle = async (e: { currentTarget: HTMLElement }, change: () => Promise<Settled>) => {
    if (busy) return
    focusBox(e)
    setBusy(true)
    const why = await change()
    setBusy(false)
    setError(why ? t(why) : '')
    if (why === null) props.onSettled()
  }
  return (
    <>
      <p className="turn-merged">{t('Merged: {pullRequests}. Is this item done?', { pullRequests: props.pullRequests.map((pr) => [`#${pr.number}`, pr.title].filter(Boolean).join(' ')).join(', ') })}</p>
      <div className="turn-merged-acts items-actions">
        <button type="button" className="mini" disabled={busy || props.disabled} onClick={(e) => void settle(e, props.notYet)}>{t('Not yet')}</button>
        <button type="button" className="primary" disabled={busy || props.disabled} onClick={(e) => void settle(e, props.done)}>{t('Mark as done')}</button>
      </div>
      {error && <p role="alert" className="turn-merged item-note error">{error}</p>}
    </>
  )
}
