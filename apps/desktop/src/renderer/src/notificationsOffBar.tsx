// One line under the top bar the first time the computer refuses to show that an agent needs the
// person (see the main process's notificationDelivery.ts), for those who never open the settings.
// Once in all: seen, it does not come at a later start, nor when notifications are turned off again.

import { useEffect, useState } from 'react'
import { t } from './i18n'
import { loadItem, saveItem } from './storage'

/** 'seen' once the person used the window it was on; 'closed' takes it off the other windows too. */
const KEY = 'oyakata.notificationsOffSaid'

export function NotificationsOffBar() {
  const [missed, setMissed] = useState(false)
  // As it was when the page loaded: seen now, it stays until it is closed.
  const [done, setDone] = useState(() => loadItem(KEY) !== null)
  useEffect(() => {
    if (done) return
    let told = false
    const stop = window.oyakata.onRequestMissed((now) => {
      told = true
      setMissed(now)
      // It went by itself, a notification being shown. Seen by then, it does not come back.
      if (!now && loadItem(KEY) !== null) setDone(true)
    })
    void window.oyakata.requestMissed().then((now) => { if (!told) setMissed(now) }, () => {})
    const closedElsewhere = (e: StorageEvent) => { if (e.key === KEY && e.newValue === 'closed') setDone(true) }
    window.addEventListener('storage', closedElsewhere)
    return () => {
      stop()
      window.removeEventListener('storage', closedElsewhere)
    }
  }, [done])
  const shown = missed && !done
  useEffect(() => {
    if (!shown) return
    // A window left in front tells nothing: a refusal mostly comes while the person is away.
    const seen = () => { if (document.hasFocus() && loadItem(KEY) === null) saveItem(KEY, 'seen') }
    const uses = ['pointermove', 'pointerdown', 'keydown'] as const
    for (const use of uses) window.addEventListener(use, seen, true)
    return () => { for (const use of uses) window.removeEventListener(use, seen, true) }
  }, [shown])
  if (!shown) return null
  const close = () => {
    saveItem(KEY, 'closed')
    setDone(true)
  }
  return (
    <div className="sign-in-bar usage-limit notifications-off" role="status">
      <span>{t(window.oyakata.platform === 'darwin'
        ? 'macOS is not showing notifications from Oyakata, so you may miss an agent that needs you.'
        : 'Windows is not showing notifications from Oyakata, so you may miss an agent that needs you.')}</span>
      <button type="button" className="mini" onClick={() => {
        window.oyakata.openNotificationSettings()
        close()
      }}>{t('Open notification settings')}</button>
      <button type="button" className="mini" onClick={close}>{t('Dismiss')}</button>
    </div>
  )
}
