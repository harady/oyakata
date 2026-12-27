// What is said of a chat its agent's usage limit stopped, and what can be done about it: above the chat
// in its pane (usageLimit.tsx), and on a phone (mobile/phoneLimit.tsx).

import { useState, type ReactNode } from 'react'
import { vendorById, type SessionLimit, type VendorId } from '@oyakata/core'
import { dateLocale, sentences, t } from './i18n'

export function limitWindowLabel(window: string | undefined): string {
  if (window === 'five_hour') return t('5-hour')
  if (window === 'seven_day') return t('weekly')
  return t('usage')
}

/** A time as the person reads it: the clock alone today, with the day when it is another. */
export function resetTimeText(at: number, now = Date.now()): string {
  const d = new Date(at)
  const today = new Date(now)
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  return sameDay
    ? d.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString(dateLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/** `handOff`, the way to another agent, is shown until another session has taken over, and again once that one is gone. */
export function LimitBand(props: {
  vendor: VendorId
  limit: Omit<SessionLimit, 'stoppedAt'>
  /** The person chose that it go on by itself at the reset. */
  goesOn: boolean
  /** Nothing can be asked now. */
  disabled?: boolean
  /** What came of the last press, where it did not go through. */
  said?: string
  /** Has it go on now; whether that was sent. */
  onContinue: () => Promise<boolean>
  /** None where the limit stopped what a bot was given: the bot is woken for it by itself. */
  onChoose?: (on: boolean) => void
  onOpenSession: (id: string) => void
  handOff?: ReactNode
  /** A way to use a reset of the limit, where there is one (resetCredit.tsx). */
  reset?: ReactNode
}) {
  const { limit, goesOn, disabled } = props
  /** The last press of Continue sent nothing. */
  const [refused, setRefused] = useState(false)
  /** One is on its way: pressed again, it would be sent twice. */
  const [sending, setSending] = useState(false)
  const agent = vendorById(props.vendor).label
  const kind = limitWindowLabel(limit.window)
  const canSchedule = limit.resetsAt !== undefined
  const { handedTo } = limit
  return (
    <div className="sign-in-bar usage-limit limit-bar" role="status">
      <span>
        {sentences(canSchedule
          ? t('{agent} hit its {kind} limit. It resets at {time}.', { agent, kind, time: resetTimeText(limit.resetsAt!) })
          : t('{agent} hit its {kind} limit.', { agent, kind }),
        goesOn && canSchedule && t('The app will continue then.'),
        handedTo && t('Handed off to {agent}.', { agent: vendorById(handedTo.vendor).label }),
        limit.overdue && refused && t('The message could not be sent. Try again in a moment.'),
        props.said)}
      </span>
      {limit.overdue && (
        <button className="mini" disabled={disabled || sending} onClick={() => {
          setRefused(false)
          setSending(true)
          void props.onContinue().then((sent) => setRefused(!sent)).finally(() => setSending(false))
        }}>
          {t('Continue')}
        </button>
      )}
      {canSchedule && props.onChoose && (
        <button className="mini" disabled={disabled} onClick={() => props.onChoose!(!goesOn)}>
          {goesOn ? t('Do not continue automatically') : t('Continue when it resets')}
        </button>
      )}
      {props.reset}
      {handedTo ? <button className="mini" onClick={() => props.onOpenSession(handedTo.id)}>{t('Open the new session')}</button> : props.handOff}
    </div>
  )
}
