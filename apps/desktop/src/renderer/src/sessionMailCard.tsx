import { useState } from 'react'
import type { BotWakeShown, PullRequestAsk, SessionMailParts } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { t } from './i18n'

/** A long message is cut here (characters, or lines) with the rest a click away. */
export const MAIL_SHOWN_CHARS = 1200
export const MAIL_SHOWN_LINES = 14

/** The start of a message that is shown while it is closed: the whole of a short one. */
export function mailPreview(body: string): { shown: string; cut: boolean } {
  const lines = body.split('\n')
  let shown = lines.slice(0, MAIL_SHOWN_LINES).join('\n')
  if (shown.length > MAIL_SHOWN_CHARS) shown = shown.slice(0, MAIL_SHOWN_CHARS)
  return { shown: shown.trimEnd(), cut: shown.length < body.length }
}

/**
 * A message that came from another session: its own card, headed by who sent it, so it is never
 * taken for the words of the person at the keyboard. The name opens the sender's session when it is
 * still there. A long message is cut, with a button to open the rest. The message that hands a task
 * over from another agent (see handoffPrompt) is shown the same way, headed by that agent.
 */
export function SessionMailCard(props: { mail: Pick<SessionMailParts, 'from' | 'vendor' | 'body'>; onOpenSender?: () => void; handoff?: boolean }) {
  const { mail, handoff } = props
  const [open, setOpen] = useState(false)
  const { shown, cut } = mailPreview(mail.body)
  const name = props.onOpenSender
    ? <button type="button" className="chat-mail-from link" onClick={props.onOpenSender}>{mail.from}</button>
    : <span className="chat-mail-from">{mail.from}</span>
  return (
    <section className="chat-mail" aria-label={handoff ? t('Handoff from {name}', { name: mail.from }) : t('Message from {name}', { name: mail.from })}>
      <header className="chat-mail-head">
        {mail.vendor && <AgentMark vendor={mail.vendor} size={14} />}
        {name}
        <span className="chat-mail-label">{handoff ? t('handed over a task') : t('sent a message')}</span>
      </header>
      <div className="chat-mail-text" dir="auto">{open || !cut ? mail.body : `${shown}…`}</div>
      {cut && (
        <button type="button" className="mini chat-mail-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('Show less') : t('Show more')}
        </button>
      )}
    </section>
  )
}

const WAKE_SOURCE: Record<BotWakeShown['kind'], (name: string) => string> = {
  schedule: (name) => t('Scheduled task “{name}”', { name }),
  report: (name) => t('Report from {name}', { name }),
  mail: (name) => t('Message from {name}', { name }),
  'pull-request': () => t('Pull request'),
  item: (name) => t('Item #{number}', { number: name }),
}

/**
 * What a bot's work conversation was woken with: each thing's words under where it came from. The
 * whole message, with what it tells the agent, is a click away.
 */
export function BotWakeCard({ entries, text }: { entries: readonly BotWakeShown[]; text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="chat-mail" aria-label={t('Message from {name}', { name: 'Oyakata' })}>
      <header className="chat-mail-head">
        <span className="chat-mail-from">Oyakata</span>
        <span className="chat-mail-label">{t('passed on what came in')}</span>
      </header>
      {open
        ? <div className="chat-mail-text" dir="auto">{text}</div>
        : entries.map((entry, i) => {
          const { shown, cut } = mailPreview(entry.text)
          return (
            <div key={i} className="chat-mail-entry">
              <div className="chat-mail-source">{WAKE_SOURCE[entry.kind](entry.name ?? '')}</div>
              <div className="chat-mail-text" dir="auto">{cut ? `${shown}…` : entry.text}</div>
            </div>
          )
        })}
      <button type="button" className="mini chat-mail-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('Show less') : t('Show the message')}
      </button>
    </section>
  )
}

const ASKED: Record<PullRequestAsk['kind'], (number: string) => string> = {
  checks: (number) => t('asked to fix the failing checks of #{number}', { number }),
  review: (number) => t('passed on new review comments on #{number}', { number }),
  conflicts: (number) => t('asked to resolve the conflicts of #{number} with its base branch', { number }),
}
/** At most this many of the checks or comments are named while the message is closed. */
const ABOUT_SHOWN = 5

/**
 * What Auto-fix asked the agent about its pull request: in a line, with what it is about. The whole message, written for the agent, is a click away.
 */
export function PullRequestAskCard(props: { ask: PullRequestAsk; text: string }) {
  const { ask, text } = props
  const [open, setOpen] = useState(false)
  const more = ask.about.length - ABOUT_SHOWN
  return (
    <section className="chat-mail" aria-label={t('Message from {name}', { name: 'Oyakata' })}>
      <header className="chat-mail-head">
        <span className="chat-mail-from">Oyakata</span>
        <span className="chat-mail-label">{ASKED[ask.kind](String(ask.number))}</span>
      </header>
      {open
        ? <div className="chat-mail-text" dir="auto">{text}</div>
        : ask.about.length > 0 && (
          <ul className="chat-mail-about" dir="auto">
            {ask.about.slice(0, ABOUT_SHOWN).map((line, i) => <li key={i}>{line}</li>)}
            {more > 0 && <li>{t('{count} more', { count: more })}</li>}
          </ul>
        )}
      <button type="button" className="mini chat-mail-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('Show less') : t('Show the message')}
      </button>
    </section>
  )
}
