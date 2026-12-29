// The phone page's settings: notes, keeping it as an app, what it is called, the computer it is
// paired with, and leaving. And the one offer of notes, above the list, until it is answered.

import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { loadItem, saveItem } from '../storage'
import { installApp, installWay, onInstallChanged } from './pageInstall'
import { PUSH_OFFERED_KEY, TOKEN_KEY } from './phoneKeeps'
import { ownPhoneName, tellPhoneName } from './phoneName'
import { inAppTab, notesSayWhat, pushState, setNotesSayWhat, turnPushOff, turnPushOn, type PushState } from './pagePush'

/** Notes on this phone while the page is closed (see pagePush.ts): where they stand, and on or off. */
function usePush() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  // Asked to turn notes on, and they are not on for a reason other than the browser blocking them.
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    void pushState().then(setState)
  }, [])
  const change = async (on: boolean) => {
    const token = loadItem(TOKEN_KEY)
    if (!token) return null
    setBusy(true)
    setFailed(false)
    let now: PushState
    try {
      now = on ? await turnPushOn(token) : await turnPushOff(token)
    } catch {
      now = await pushState()
    }
    setState(now)
    setFailed(on && now !== 'on' && now !== 'blocked')
    setBusy(false)
    return now
  }
  return { state, busy, failed, change }
}

/** Why notes are not on after the person asked for them, and what to do. */
function PushProblem(props: { state: PushState | null; failed: boolean }) {
  if (props.state === 'blocked') return <p className="warn" role="alert">{t('Notifications are blocked for this page. Allow them in the browser’s settings for this site.')}</p>
  return props.failed ? <p className="warn" role="alert">{t('Notifications could not be turned on. Try again.')}</p> : null
}

/** Offered at the top of the list until notes are on or it is put away: the settings are where it is changed afterwards. */
export function PushOffer(props: { onShown: (shown: boolean) => void }) {
  const { state, busy, failed, change } = usePush()
  const [done, setDone] = useState(() => loadItem(PUSH_OFFERED_KEY) === '1')
  // Whether the person has tried here: what stopped it is then said in the offer's place.
  const [tried, setTried] = useState(false)
  const blocked = state === 'blocked'
  const shown = !done && (state === 'off' || (tried && (failed || blocked)))
  // Until it is known whether notes can come here, nothing else is offered either.
  const unknown = !done && state === null
  useEffect(() => props.onShown(shown || unknown), [shown, unknown])
  if (!shown) return null
  const putAway = () => {
    saveItem(PUSH_OFFERED_KEY, '1')
    setDone(true)
  }
  // The browser's own question comes from this tap.
  const turnOn = () => {
    setTried(true)
    void change(true).then((now) => {
      if (now === 'on') putAway()
    })
  }
  return (
    <aside className="phone-offer phone-push-offer">
      <p>{t('Get a notification when an agent finishes or needs you.')}</p>
      <PushProblem state={state} failed={failed} />
      {!blocked && <button type="button" className="phone-offer-yes" disabled={busy} onClick={turnOn}>{t('Turn on')}</button>}
      <button type="button" className="phone-offer-no" disabled={busy} onClick={putAway}>{blocked ? t('Close') : t('Not now')}</button>
    </aside>
  )
}

export function PhoneSettings(props: { computer?: { name: string; version: string }; /** It does not do all this page can. */ older: boolean; onBack: () => void; onUnpair: () => Promise<void> }) {
  const { state, busy, failed, change } = usePush()
  const [, setSeen] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [sayWhat, setSayWhat] = useState(notesSayWhat)
  useEffect(() => onInstallChanged(() => setSeen((n) => n + 1)), [])
  const way = installWay()
  // The computer's name for this phone; null until it says (or from an app too old to).
  const [name, setName] = useState<string | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [own, setOwn] = useState('')
  useEffect(() => {
    void ownPhoneName().then(async (said) => {
      setOwn(said)
      setName(await tellPhoneName(loadItem(TOKEN_KEY) ?? '', { own: said }))
    })
  }, [])
  const save = async () => {
    const kept = await tellPhoneName(loadItem(TOKEN_KEY) ?? '', { own, given: typed ?? '' })
    if (kept) setName(kept)
    setTyped(null)
  }
  const installed = matchMedia('(display-mode: standalone)').matches
  return (
    <div className="phone">
      <header className="phone-head">
        <button className="phone-back" onClick={props.onBack} aria-label={t('Back')}>‹</button>
        <span className="phone-chat-title">{t('Settings')}</span>
      </header>
      {/* A tab of the app has neither: see otherComputer.tsx. */}
      {!inAppTab && <><section className="phone-setting phone-push">
        <h2>{t('Notifications')}</h2>
        {state === 'unsupported' ? <p>{t('This browser cannot be notified. On an iPhone, add the page to the Home Screen first.')}</p> : (
          <label>
            <input type="checkbox" checked={state === 'on'} disabled={busy || state === null || state === 'blocked'} onChange={(e) => void change(e.currentTarget.checked)} />
            {t('Notify this phone when an agent finishes or needs you')}
          </label>
        )}
        {state === 'on' && (
          <label>
            <input type="checkbox" checked={sayWhat} onChange={(e) => void setNotesSayWhat(e.currentTarget.checked).catch(() => undefined).finally(() => setSayWhat(notesSayWhat()))} />
            {t('Show what it is about')}
          </label>
        )}
        <PushProblem state={state} failed={failed} />
      </section>
      <section className="phone-setting phone-install">
        <h2>{t('App')}</h2>
        {way === 'prompt' ? <button type="button" className="phone-new" onClick={() => void installApp()}>{t('Install app')}</button> : (
          <p>{installed ? t('Opened as an installed app.') : way === 'share' ? t('To install Oyakata as an app, tap Share, then Add to Home Screen.') : t('Install it from the browser’s menu: Add to Home screen.')}</p>
        )}
      </section></>}
      <section className="phone-setting">
        <h2>{inAppTab ? t('This device') : t('This phone')}</h2>
        {name === null ? <p>{own}</p> : (
          <form className="phone-rename" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <input value={typed ?? name} aria-label={inAppTab ? t('Name of this device') : t('Name of this phone')} maxLength={60} onChange={(e) => setTyped(e.currentTarget.value)} />
            <button type="submit" className="phone-new" disabled={typed === null || typed === name}>{t('Save')}</button>
          </form>
        )}
      </section>
      {(props.computer || props.older) && (
        <section className="phone-setting phone-computer">
          <h2>{t('Connected computer')}</h2>
          {props.computer && <p>{props.computer.name} · Oyakata {props.computer.version}</p>}
          {props.older && <p>{t('Oyakata on the computer is older than this page. Update it there to use all that the page can do.')}</p>}
        </section>
      )}
      <section className="phone-setting">
        <button type="button" className="phone-unpair" disabled={leaving} onClick={() => { if (confirm(inAppTab ? t('Unpair this device? To use it again, open a new link from the other computer.') : t('Unpair this phone? To use it again, scan a new pairing code on the computer.'))) { setLeaving(true); void props.onUnpair() } }}>{inAppTab ? t('Unpair this device') : t('Unpair this phone')}</button>
      </section>
    </div>
  )
}
