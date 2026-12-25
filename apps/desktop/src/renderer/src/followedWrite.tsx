// A push or a commit runs as long as its hooks do. Its dialog says for how long, and can stop it.

import { useCallback, useEffect, useRef, useState } from 'react'
import { elapsedText } from './chatFormat'
import { t } from './i18n'

/** One is said to take a while once it has run this long. */
const PROGRESS_AFTER_S = 5

/** `keyWindow`: a commit signed with GPG, whose passphrase may be asked for in a window behind the app's. */
type Under = { seconds: number; last: string; keyWindow?: true }

/** The push or commit under way in a folder, looked at while `on`. `under`: null when none is known to run. */
export function useFollowedWrite(folder: string, on: boolean) {
  const [under, setUnder] = useState<Under | null>(null)
  const [stopping, setStopping] = useState(false)
  /** Whether stopping the last one was asked for. */
  const stopAsked = useRef(false)
  useEffect(() => {
    setUnder(null)
    if (!on) return
    let live = true
    const read = () => void window.oyakata.changesPushProgress(folder).then((now) => live && setUnder(now), () => {})
    const timer = setInterval(read, 2000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [on, folder])
  const starts = useCallback(() => {
    setStopping(false)
    stopAsked.current = false
  }, [])
  const stop = useCallback(async () => {
    setStopping(true)
    stopAsked.current = true
    if (!await window.oyakata.stopChangesPush(folder).catch(() => false)) starts()
  }, [folder, starts])
  return { under, stopping, stopAsked, starts, stop }
}

export function FollowedWrite({ under, pushing }: { under: Under | null; pushing?: boolean }) {
  return under && under.seconds >= PROGRESS_AFTER_S && <div role="status">
    <p>{t(pushing ? 'Pushing for {time}. Git and its hooks are still at work.' : 'Committing for {time}. Git and its hooks are still at work.', { time: elapsedText(under.seconds) })}</p>
    {under.keyWindow && !pushing && <p>{t("A window asking for the key's passphrase may be open behind this one.")}</p>}
    {under.last && <p><bdi>{under.last}</bdi></p>}
  </div>
}
