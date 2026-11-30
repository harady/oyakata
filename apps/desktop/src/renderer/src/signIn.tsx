// The bar a pane shows when its agent's sign-in no longer works: the person starts the agent's
// own sign-in from it, and goes on once signed in. Nothing opens by itself, and the app never
// sees the account's keys.

import { useSyncExternalStore } from 'react'
import { runsChatOnly, signInAfter, vendorById, type Session, type SessionStatus, type SignInNews, type SignInNeed, type SignInNeeds, type VendorId } from '@oyakata/core'
import { t } from './i18n'

let all: SignInNeeds = {}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteSignIn(sessionId: string, vendor: VendorId, news: SignInNews): void {
  const next = signInAfter(all, sessionId, vendor, news)
  if (next === all) return
  all = next
  for (const listener of listeners) listener()
}

export function signInStateOf(sessionId: string): SignInNeed | undefined {
  return all[sessionId]?.state
}

export function SignInBar(props: { session: Session; status: SessionStatus; onSignIn: () => void; onContinue: () => void }) {
  const state = useSyncExternalStore(subscribe, () => signInStateOf(props.session.id))
  // Gone on by itself once signed in: nothing to press.
  if (!state || (state === 'signed-in' && props.status === 'working')) return null
  const agent = vendorById(props.session.vendor).label
  return (
    <div className={`sign-in-bar ${state}`} role="status">
      <span>
        {state === 'expired'
          ? t('{agent} could not sign in: its sign-in has expired.', { agent })
          : state === 'signed-in'
            ? t('Signed in to {agent}.', { agent })
            : runsChatOnly(props.session)
              ? t('Finish signing in in the terminal beside this one.')
              : t('Finish signing in in the terminal.')}
      </span>
      {state === 'signed-in' ? (
        <button className="primary" onClick={props.onContinue}>
          {t('Continue')}
        </button>
      ) : (
        <button className={state === 'expired' ? 'primary' : 'mini'} onClick={props.onSignIn}>
          {state === 'expired' ? t('Sign in') : t('Start over')}
        </button>
      )}
    </div>
  )
}
