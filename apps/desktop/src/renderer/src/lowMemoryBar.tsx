// One line under the top bar while the computer is about to run out of memory (see the main
// process's lowMemory.ts): it leads to the list of what each session takes, where one can be stopped.

import { useEffect, useState } from 'react'
import { t } from './i18n'

export function LowMemoryBar(props: { onOpen: () => void }) {
  const [low, setLow] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    const change = (now: boolean) => {
      setLow(now)
      // Low again after there was enough is said again.
      if (!now) setDismissed(false)
    }
    const stop = window.oyakata.onLowMemory(change)
    void window.oyakata.memoryIsLow().then(change, () => {})
    return stop
  }, [])
  if (!low || dismissed) return null
  return (
    <div className="sign-in-bar usage-limit low-memory" role="alert">
      <span>{t('Your computer is running out of memory and may stop responding. Stop a session you do not need now, or close another program.')}</span>
      <button type="button" className="mini" onClick={props.onOpen}>{t('Resource manager')}</button>
      <button type="button" className="mini" onClick={() => setDismissed(true)}>{t('Dismiss')}</button>
    </div>
  )
}
