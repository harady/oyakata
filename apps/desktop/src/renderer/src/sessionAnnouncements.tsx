import { useEffect, useState } from 'react'
import { t } from './i18n'

/** Keep one empty region mounted before the first message. A new turn can have the same wording. */
export function SessionAnnouncements() {
  const [message, setMessage] = useState({ sequence: 0, text: '' })
  useEffect(() => window.oyakata.onSessionAnnouncements(changes => {
    const text = changes.map(({ title, reason }) => reason === 'needs-you'
      ? t('Your turn in {name}.', { name: title })
      : reason === 'stopped' ? t('{name} stopped before finishing.', { name: title })
        : t('{name} finished.', { name: title })).join(' ')
    setMessage(previous => ({ sequence: previous.sequence + 1, text }))
  }), [])
  return (
    <div className="session-announcements" role="status" aria-live="polite" aria-atomic="true">
      {message.text && <span key={message.sequence}>{message.text}</span>}
    </div>
  )
}
