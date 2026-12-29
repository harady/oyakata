// Putting a session behind "Show more" until a time: what the menu and the row say of it, and the
// dialog that asks for a time of the user's own.

import { useEffect, useId, useRef, useState } from 'react'
import { dateLocale, t } from './i18n'

/** A time as the row's hover and the menu say it. */
export const snoozeTimeText = (at: number): string =>
  new Date(at).toLocaleString(dateLocale(), { month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })

export const clockText = (at: number): string => new Date(at).toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })

/** A time as a `datetime-local` field takes it: the computer's own clock, to the minute. */
function fieldValue(at: number): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

export function SnoozeDialog(props: { title: string; initial: number; onPick: (until: number) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [value, setValue] = useState(() => fieldValue(props.initial))
  const until = new Date(value).getTime()
  const ahead = until > Date.now()
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="modal snooze-dialog" aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); props.onClose() }}>
      <form onSubmit={(e) => { e.preventDefault(); if (new Date(value).getTime() > Date.now()) props.onPick(new Date(value).getTime()) }}>
        <h1 id={heading}>{t('Move "{title}" to “Show more” until', { title: props.title })}</h1>
        <input type="datetime-local" aria-labelledby={heading} autoFocus required value={value} min={fieldValue(Date.now())} onChange={(e) => setValue(e.target.value)} />
        <footer className="worktree-cleanup-actions">
          <button type="button" onClick={props.onClose}>{t('Cancel')}</button>
          <button type="submit" className="primary" disabled={!ahead}>{t('Move to “Show more”')}</button>
        </footer>
      </form>
    </dialog>
  )
}
