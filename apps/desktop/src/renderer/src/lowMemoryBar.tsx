// One line under the top bar while the computer is about to run out of memory (see the main
// process's lowMemory.ts): it leads to the list of what each session takes, where one can be stopped.
// With no session running on this computer there is nothing to stop here, and it says nothing.

import { useEffect, useState } from 'react'
import { t } from './i18n'

/** Dismissed, it is not said again for this long, also when there was enough in between: a computer with little to spare goes back and forth. */
const QUIET_MS = 60 * 60_000

export function LowMemoryBar(props: { sessionRunning: boolean; onOpen: () => void }) {
  const [low, setLow] = useState(false)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  /** There was enough again since it was dismissed. */
  const [hadEnough, setHadEnough] = useState(false)
  useEffect(() => {
    const change = (now: boolean) => {
      setLow(now)
      if (!now) setHadEnough(true)
    }
    const stop = window.oyakata.onLowMemory(change)
    void window.oyakata.memoryIsLow().then(change, () => {})
    return stop
  }, [])
  useEffect(() => {
    if (dismissedAt === null || !hadEnough) return
    const timer = setTimeout(() => setDismissedAt(null), Math.max(0, dismissedAt + QUIET_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [dismissedAt, hadEnough])
  if (!low || dismissedAt !== null || !props.sessionRunning) return null
  return (
    <div className="sign-in-bar usage-limit low-memory" role="alert">
      <span>{t('Your computer is running out of memory and may stop responding. Stop a session you do not need now, or close another program.')}</span>
      <button type="button" className="mini" onClick={props.onOpen}>{t('Resource manager')}</button>
      <button type="button" className="mini" onClick={() => { setHadEnough(false); setDismissedAt(Date.now()) }}>{t('Dismiss')}</button>
    </div>
  )
}
