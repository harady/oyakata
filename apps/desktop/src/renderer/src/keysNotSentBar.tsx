// A line over a terminal when what was typed before it connected was let go of (see earlyKeys.ts in the main process).
import { useSyncExternalStore } from 'react'
import { t } from './i18n'
import { createListeners } from './listeners'

const notSent = new Set<string>()
const { subscribe, tell } = createListeners()
let wired = false

function listen(listener: () => void): () => void {
  if (!wired) {
    wired = true
    window.oyakata.onKeysNotSent((id) => {
      notSent.add(id)
      tell()
    })
  }
  return subscribe(listener)
}

export function KeysNotSentBar({ sessionId }: { sessionId: string }) {
  if (!useSyncExternalStore(listen, () => notSent.has(sessionId))) return null
  return (
    <div className="sign-in-bar usage-limit keys-not-sent" role="status">
      <span>{t('What you typed before the terminal connected was not sent.')}</span>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => {
        notSent.delete(sessionId)
        tell()
      }}>×</button>
    </div>
  )
}
