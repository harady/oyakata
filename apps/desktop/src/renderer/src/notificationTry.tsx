import { useEffect, useState } from 'react'
import type { NotificationHealth, NotificationTest } from '../../shared/api'
import { t } from './i18n'

function whatIsWrong(health: 'failed' | 'unsupported'): string {
  if (health === 'unsupported') return t('This computer has nothing that shows notifications, so you may miss an agent that needs you. On Linux, install libnotify and a notification service.')
  const { platform } = window.oyakata
  if (platform === 'win32') return t('Windows did not show the last notification from Oyakata, so you may miss an agent that needs you. Turn notifications on for Oyakata in the settings of Windows.')
  if (platform === 'darwin') return t('macOS did not show the last notification from Oyakata, so you may miss an agent that needs you. Turn on Allow notifications for Oyakata in System Settings.')
  return t('Your desktop did not show the last notification from Oyakata, so you may miss an agent that needs you. Look at its notification settings.')
}

/** Under the notification settings: one to try, and what to do when the computer does not show them. */
export function NotificationTry() {
  const [health, setHealth] = useState<NotificationHealth>('ok')
  const [tried, setTried] = useState<NotificationTest | 'sending' | null>(null)
  useEffect(() => {
    void window.oyakata.notificationHealth().then(setHealth, () => {})
  }, [])
  const send = async () => {
    setTried('sending')
    const answer = await window.oyakata.testNotification().catch((): NotificationTest => 'failed')
    setTried(answer)
    setHealth(answer === 'sent' ? 'ok' : answer)
  }
  const said = health !== 'ok' ? whatIsWrong(health)
    : tried === 'sent' ? t('Sent. If none appeared, look at the notification settings of this computer: they may be off for Oyakata, or held back by Do not disturb.') : ''
  return (
    <div className="notification-try">
      {said && <p className={health === 'ok' ? 'hint' : 'hint warn'} role="status">{said}</p>}
      <div className="notification-try-buttons">
        <button type="button" className="mini" disabled={tried === 'sending'} onClick={() => void send()}>{t('Send a test notification')}</button>
        {said && health !== 'unsupported' && window.oyakata.platform !== 'linux' && (
          <button type="button" className="mini" onClick={() => window.oyakata.openNotificationSettings()}>{t('Open notification settings')}</button>
        )}
      </div>
    </div>
  )
}
