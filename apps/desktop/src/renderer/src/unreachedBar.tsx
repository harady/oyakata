// The bar a pane shows when a turn got no reply (see core's unreached.ts): the person asks the
// agent to go on from it. Nothing is sent unless pressed.

import { useSyncExternalStore } from 'react'
import { vendorById, type Session, type SessionStatus } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'

const unreached = new Set<string>()
const { subscribe, tell } = createListeners()

export function noteUnreached(sessionId: string, failed: boolean): void {
  if (unreached.has(sessionId) === failed) return
  if (failed) unreached.add(sessionId)
  else unreached.delete(sessionId)
  tell()
}

export function UnreachedBar(props: { session: Session; status: SessionStatus; onContinue: () => boolean }) {
  const { session } = props
  const failed = useSyncExternalStore(subscribe, () => unreached.has(session.id))
  // Hidden while it works, and once its process is gone there is nothing to send to.
  if (!failed || props.status === 'working' || props.status === 'exited') return null
  return (
    <div className="sign-in-bar unreached" role="status">
      <span>{t('Could not get a reply from {agent}.', { agent: vendorById(session.vendor).label })}</span>
      <button
        className="primary"
        onClick={() => {
          // Not asked (something waits in the terminal's box): the bar stays, to be pressed again.
          if (props.onContinue()) noteUnreached(session.id, false)
        }}
      >
        {t('Continue')}
      </button>
    </div>
  )
}
