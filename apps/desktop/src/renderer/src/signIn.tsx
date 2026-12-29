// The bar a pane shows when its agent's sign-in no longer works: the person starts the agent's
// own sign-in from it, and goes on once signed in. Nothing opens by itself, and the app never
// sees the account's keys.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { loginEndsSoon, parsePlace, runsChatOnly, signInAfter, vendorById, type Session, type SessionStatus, type SignInNews, type SignInNeed, type SignInNeeds } from '@oyakata/core'
import { dateLocale, t } from './i18n'
import { shownWords } from '../../shared/shownText'
import { createListeners } from './listeners'
import { macSignInText, useOnMac } from './onMac'
import { useAgentCheck } from './agents'
import { loadItem, saveItem } from './storage'

let all: SignInNeeds = {}
const { subscribe, tell } = createListeners()

export function noteSignIn(session: Session, news: SignInNews): void {
  const next = signInAfter(all, session, news)
  if (next === all) return
  all = next
  tell()
}

export function signInStateOf(sessionId: string): SignInNeed | undefined {
  return all[sessionId]?.state
}

/** The day (local) the person last put off a Claude sign-in ending soon, by account: it is told once a day. */
const endingKey = (account?: string) => `oyakata.loginEndingTold:${account ?? ''}`
const today = () => new Date().toDateString()
/** When the sign-in check was last asked again because the window came back in front, by account: shared by its panes. */
const lastAsked = new Map<string, number>()
const ASK_AGAIN_MS = 30_000

/**
 * Above a Claude session whose sign-in ends within 3 days: the sign-in lasts a limited time, and
 * when it ends every session stops at once. It reads the answer the app already has of the
 * sign-in check (nothing new runs on a timer), is told once a day, and starts the same sign-in
 * as the bar above.
 */
export function LoginEndingBar(props: { session: Session; command: string; onSignIn: () => void }) {
  const account = props.session.account?.folder
  const { check, recheck, reread } = useAgentCheck('claude', props.command, undefined, true, account)
  const failed = useSyncExternalStore(subscribe, () => signInStateOf(props.session.id))
  const [told, setTold] = useState(() => loadItem(endingKey(account)) === today())
  // What the last answer said, kept while the next is awaited (the check reads as none meanwhile): the bar stays in place.
  const [known, setKnown] = useState<number | undefined>()
  useEffect(() => {
    if (check) setKnown(check.signIn === 'signed-in' ? check.loginExpiresAt : undefined)
  }, [check])
  const expiresAt = known
  const ending = loginEndsSoon(expiresAt, Date.now())
  const signedOut = !!failed
  const recheckRef = useRef(recheck)
  recheckRef.current = recheck
  const rereadRef = useRef(reread)
  rereadRef.current = reread
  // While the end is near, when the window is back in front: the day may have turned (read from what is kept, nothing runs),
  // and once signed in again the answer changes, so ask again, at most every 30 seconds for all the panes of an account.
  useEffect(() => {
    if (!ending) return
    const back = () => {
      const put = loadItem(endingKey(account)) === today()
      setTold(put)
      if (put || signedOut) return
      const now = Date.now()
      if (now - (lastAsked.get(account ?? '') ?? 0) < ASK_AGAIN_MS) {
        // Another pane of the account asked a moment ago: take its answer (nothing runs), so no pane keeps an older date.
        rereadRef.current()
        return
      }
      lastAsked.set(account ?? '', now)
      recheckRef.current()
    }
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [ending, account, signedOut])
  if (!ending || told || signedOut || expiresAt === undefined) return null
  const put = () => {
    saveItem(endingKey(account), today())
    setTold(true)
  }
  const date = new Date(expiresAt).toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' })
  return (
    <div className="sign-in-bar usage-limit login-ending" role="status">
      <span>{t('Your Claude sign-in ends on {date}. Sign in again before then, or all your Claude sessions stop.', { date })}</span>
      <button className="mini" onClick={put}>
        {t('Not now')}
      </button>
      <button
        className="primary"
        onClick={() => {
          put()
          props.onSignIn()
        }}
      >
        {t('Sign in')}
      </button>
    </div>
  )
}

export function SignInBar(props: { session: Session; status: SessionStatus; onSignIn: () => void; onContinue: () => void }) {
  const state = useSyncExternalStore(subscribe, () => signInStateOf(props.session.id))
  const onMac = useOnMac(state === 'expired' ? parsePlace(props.session.cwd)?.machine : null)
  // Gone on by itself once signed in: nothing to press.
  if (!state || (state === 'signed-in' && props.status === 'working')) return null
  const agent = vendorById(props.session.vendor).label
  return (
    <div className={`sign-in-bar ${state}`} role="status">
      <span>
        {state === 'expired'
          ? `${props.session.account ? t('{agent} is not signed in with the account {account}.', { agent, account: shownWords(props.session.account.name) }) : t('{agent} is not signed in.', { agent })}${onMac ? ` ${macSignInText()}` : ''}`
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
