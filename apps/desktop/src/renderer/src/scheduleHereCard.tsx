// The card a chat's agent opens with `oyakata schedule add --here` (see main/scheduleHere.ts): what
// would be sent here and when, for the person to confirm. Nothing is made until they do.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { claudeContextPercent, SCHEDULED_CHAT_DAYS, type ScheduleHereAsk } from '@oyakata/core'
import { useAgentInfo } from './agents'
import { dateLocale, t } from './i18n'
import { createListeners } from './listeners'
import { scheduleWords } from './scheduleWords'

let asks: readonly ScheduleHereAsk[] = []
const listeners = createListeners()
let started = false

function start(): void {
  if (started) return
  started = true
  const read = () => void window.oyakata.scheduleHereAsks().then((now) => { asks = now; listeners.tell() }, () => {})
  window.oyakata.onScheduleHereChanged(read)
  read()
}

/** The card open in a session, if any. */
export function useScheduleHereAsk(sessionId: string): ScheduleHereAsk | undefined {
  useEffect(start, [])
  return useSyncExternalStore(listeners.subscribe, () => asks.find((a) => a.sessionId === sessionId))
}

/** `stream`: Claude Code run as a chat, which counts its context its own way (see claudeContextPercent). */
export function ScheduleHereCard(props: { ask: ScheduleHereAsk; stream?: boolean }) {
  const { ask } = props
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const context = useAgentInfo(ask.sessionId)?.context
  const percent = context && Math.round(props.stream ? claudeContextPercent(context) : context.percent)
  const answer = (yes: boolean) => {
    setBusy(true)
    setProblem(null)
    void window.oyakata
      .answerScheduleHere(ask.id, yes)
      .catch(() => 'save')
      .then((why) => {
        setProblem(why)
        setBusy(false)
      })
  }
  return (
    <div className="approval schedule-here-card" role="alertdialog" aria-label={t('Continue this chat on a schedule?')}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          ?
        </span>
        <b>{t('Continue this chat on a schedule?')}</b>
      </div>
      <dl>
        <dt>{t('Name')}</dt>
        <dd>{ask.name}</dd>
        <dt>{t('When')}</dt>
        <dd>{scheduleWords(ask.schedule)}</dd>
        <dt>{t('Message')}</dt>
        <dd className="schedule-here-prompt">{ask.prompt}</dd>
        <dt>{t('Until')}</dt>
        <dd>{t('{date} ({days} days)', { date: new Date(ask.until).toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' }), days: SCHEDULED_CHAT_DAYS })}</dd>
      </dl>
      <div className="approval-summary">
        {t('Each time, this whole conversation is read again: the longer it is, the more usage it takes.')}
        {percent !== undefined && <> {t('Context now: {percent}%', { percent })}</>}
      </div>
      <div className="approval-actions">
        <button className="primary" disabled={busy} onClick={() => answer(true)}>
          {t('Create schedule')}
        </button>
        <button className="mini" disabled={busy} onClick={() => answer(false)}>
          {t('Cancel')}
        </button>
      </div>
      {problem && <div className="composer-note ask">{problem === 'name' ? t('A scheduled task is named {name} already. Remove or rename it, then try again.', { name: ask.name }) : t('It could not be saved.')}</div>}
    </div>
  )
}
