// One line under the top bar when the session host went by itself and the sessions it ran with it
// (see the main process's hostStopped.ts): how many stopped, and a button that starts them all
// again. Gone once they are being started, or closed.

import { useEffect, useState } from 'react'
import { t } from './i18n'

/** `there`: whether a session is still there to be started (not removed or archived meanwhile). */
export function HostStoppedBar(props: { there: (sessionId: string) => boolean }) {
  const [ids, setIds] = useState<readonly string[]>([])
  useEffect(() => {
    let told = false
    const off = window.oyakata.onHostStoppedList((now) => {
      told = true
      setIds(now)
    })
    void window.oyakata.hostStopped().then((now) => { if (!told) setIds(now) }, () => {})
    return off
  }, [])
  const count = ids.filter(props.there).length
  if (!count) return null
  return (
    <div className="sign-in-bar usage-limit host-stopped" role="alert">
      <span>{count === 1 ? t('1 session stopped.') : t('{count} sessions stopped.', { count })}</span>
      <button type="button" className="mini" onClick={() => window.oyakata.resumeStopped()}>{t('Resume all')}</button>
      <button type="button" className="mini" onClick={() => window.oyakata.dismissStopped()}>{t('Dismiss')}</button>
    </div>
  )
}
