// The resets of its limits a Codex account holds: how many and when the first ends, in the usage list;
// and, once a limit is used up, a button to use one there and above a chat that limit stopped. A press
// always asks first, with Cancel chosen; only a yes uses one (see main/codexResetCredit.ts). Nothing
// here uses one by itself, and no phone shows the button: only the readings of this computer are of
// its accounts.

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { formatResetIn, offersReset, sameAccountFolder, usageKey, type VendorUsage } from '@oyakata/core'
import type { ResetCreditAnswer } from '../../shared/api'
import { createListeners } from './listeners'
import { currentLanguage, t } from './i18n'

interface AccountState {
  /** A reset is on its way. */
  busy?: true
  /** What came of the last, and when. */
  said?: ResetCreditAnswer
  at?: number
  /** Who it was for: an answer that did not come is tried again only while they are signed in. */
  who?: string
}

/** How long what came of a press is said. */
const SAID_FOR_MS = 10 * 60_000

let readings: readonly VendorUsage[] = []
let states = new Map<string, AccountState>()
/** The question open now, of the account by its folder (unset: the usual one); `again`: a try again, for `who`. */
let asking: { account?: string; accountName?: string; again?: { who: string } } | null = null
/** Who is signed in with each account at its last reading, by usageKey, as main tells it; asked only after an answer that did not come. */
let whoNow = new Map<string, string | null>()
const { subscribe, tell } = createListeners()
const used = new Set<(account: string | undefined) => void>()

/** The readings as the usage bar has them. */
export function noteUsageReadings(list: readonly VendorUsage[]): void {
  readings = list
  tell()
}

/** Told when a reset of an account's limits was used. */
export function onResetUsed(listener: (account: string | undefined) => void): () => void {
  used.add(listener)
  return () => {
    used.delete(listener)
  }
}

const readingOf = (account: string | undefined) => readings.find((r) => r.vendor === 'codex' && sameAccountFolder(r.account, account))
const stateOf = (account: string | undefined) => states.get(usageKey('codex', account))

function setState(account: string | undefined, next: AccountState): void {
  states = new Map(states).set(usageKey('codex', account), next)
  tell()
}

/** Uses one for `who`, who was signed in when the question opened; `again`: tries again the attempt that did not answer. */
async function spendOne(account: string | undefined, who: string, again: boolean): Promise<void> {
  if (stateOf(account)?.busy) return
  setState(account, { busy: true, who })
  const said = await window.oyakata.spendCodexResetCredit(account, who, again).catch((): ResetCreditAnswer => 'failed')
  setState(account, { said, at: Date.now(), who })
  if (said === 'reset') for (const listener of used) listener(account)
}

/** "12 days" or "5h 3m" until `at`, in the app's language. */
function untilText(at: number, now: number): string {
  const days = Math.floor((at - now) / 86_400_000)
  if (days >= 1) return days === 1 ? t('1 day') : t('{n} days', { n: days })
  const text = formatResetIn(at, now)
  if (text === 'now') return t('now')
  if (currentLanguage() !== 'ja') return text
  return text.replace(/(\d+)h/g, '$1時間').replace(/(\d+)m/g, '$1分')
}

const countText = (n: number) => (n === 1 ? t('1 reset available') : t('{count} resets available', { count: n }))

const SAID: Record<ResetCreditAnswer, () => string> = {
  reset: () => t('Codex limits were reset.'),
  nothingToReset: () => t('There is nothing to reset now. No reset was used.'),
  noCredit: () => t('This account has no resets left.'),
  alreadyRedeemed: () => t('That reset has already been used.'),
  failed: () => t('The reset did not finish. Trying again uses no more resets.'),
  notRead: () => t("No reset was used: Codex's usage could not be read."),
  otherAccount: () => t('No reset was used: the usage shown was not current. It has been read again; check it, then try again.'),
}

/**
 * What a press is now: being used, what came of it, and the button while one can be used. After an
 * answer that did not come, who is signed in is asked at each reading: what came of it is said, and
 * tried again, only while they are the one it was for.
 */
function useAccount(account: string | undefined) {
  useSyncExternalStore(subscribe, () => states)
  useSyncExternalStore(subscribe, () => readings)
  useSyncExternalStore(subscribe, () => whoNow)
  const reading = readingOf(account)
  const state = stateOf(account)
  const failed = state?.said === 'failed'
  useEffect(() => {
    if (!failed) return
    let gone = false
    void window.oyakata.codexResetWho(account).catch(() => null).then((who) => {
      const key = usageKey('codex', account)
      if (gone || (whoNow.has(key) && whoNow.get(key) === who)) return
      whoNow = new Map(whoNow).set(key, who)
      tell()
    })
    return () => {
      gone = true
    }
  }, [account, reading, failed])
  return { reading, state }
}

/** Whether what came of a press is still of who is signed in: always, but for an answer that did not come. */
const ofWhoNow = (account: string | undefined, state: AccountState | undefined) =>
  state?.said !== 'failed' || (!!state.who && whoNow.get(usageKey('codex', account)) === state.who)

/** What of a press is said: one made within SAID_FOR_MS, and after `since` when given. */
const recent = (state: AccountState | undefined, since = 0): state is AccountState & { said: ResetCreditAnswer } =>
  !!state?.said && (state.at ?? 0) >= since && Date.now() - (state.at ?? 0) < SAID_FOR_MS

/**
 * The button for `account`; nothing while none can be used. After an answer that did not come, it tries
 * again, asking first as before (main keeps the attempt, so it spends no more). `since`: what came of a
 * press before then is not this place's.
 */
export function ResetCreditButton(props: { account?: string; accountName?: string; now: number; since?: number }) {
  const { reading, state } = useAccount(props.account)
  const offered = offersReset(reading, props.now)
  const tryAgain = recent(state, props.since) && state.said === 'failed' && ofWhoNow(props.account, state)
  return (
    <>
      {(offered || state?.busy) && !tryAgain && (
        <button
          type="button"
          className="mini reset-credit-use"
          disabled={state?.busy}
          title={reading?.resetCredits ? t('Uses 1 of your {count} resets', { count: reading.resetCredits.available }) : undefined}
          onClick={() => {
            asking = { account: props.account, accountName: props.accountName }
            tell()
          }}
        >
          {state?.busy ? t('Using a reset…') : t('Use reset')}
        </button>
      )}
      {tryAgain && (
        <button type="button" className="mini reset-credit-use" onClick={() => {
          asking = { account: props.account, accountName: props.accountName, ...(state.who ? { again: { who: state.who } } : {}) }
          tell()
        }}>
          {t('Try again')}
        </button>
      )}
    </>
  )
}

/**
 * What came of the last press for `account`, as one sentence; '' when there is none to say.
 * `since`: only of a press after then; `failedOnly`: only where it did not go through.
 */
export function useResetCreditSaid(account: string | undefined, since?: number, failedOnly = false): string {
  const { state } = useAccount(account)
  return recent(state, since) && !(failedOnly && state.said === 'reset') && ofWhoNow(account, state) ? SAID[state.said]() : ''
}

/** In a Codex entry of the usage list: how many resets it holds and when the first ends, the button, and what came of a press. */
export function ResetCreditRow(props: { usage: VendorUsage; accountName?: string; now: number }) {
  const { usage: u, now } = props
  const said = useResetCreditSaid(u.account)
  const credits = u.resetCredits
  if (u.vendor !== 'codex' || (!credits && !said)) return null
  return (
    <div className="reset-credit">
      {credits && (
        <span className="reset-credit-text">
          {countText(credits.available)}
          {credits.expiresAt !== null && credits.expiresAt > now && <small>{t('Earliest expires in {time}', { time: untilText(credits.expiresAt, now) })}</small>}
        </span>
      )}
      <ResetCreditButton account={u.account} accountName={props.accountName} now={now} />
      {said && <p className="reset-credit-said" role="status">{said}</p>}
    </div>
  )
}

/** The question before a reset is used, over the window; Cancel is chosen as it opens. */
export function ResetCreditDialog() {
  const open = useSyncExternalStore(subscribe, () => asking)
  return open && <Question account={open.account} accountName={open.accountName} again={open.again} />
}

/** `again`: a try again, which is only for who the attempt was for. */
function Question(props: { account?: string; accountName?: string; again?: { who: string } }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const reading = useAccount(props.account).reading
  const credits = reading?.resetCredits
  const now = Date.now()
  /** Who was signed in when it opened (a try again: who it was for): undefined until known. */
  const [who, setWho] = useState<string | null | undefined>(props.again?.who)
  const close = () => {
    asking = null
    tell()
  }
  // Asked as it opens, and again at each reading meanwhile: another account signed in, or one that
  // cannot be told, closes it, and nothing is used.
  useEffect(() => {
    let gone = false
    void window.oyakata.codexResetWho(props.account).catch(() => null).then((signedIn) => {
      if (gone) return
      if (signedIn === null || (who !== undefined && signedIn !== who)) {
        close()
        setState(props.account, { said: 'otherAccount', at: Date.now() })
      } else if (who === undefined) setWho(signedIn)
    })
    return () => {
      gone = true
    }
  }, [reading]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog ref={dialog} className="modal reset-credit-ask" aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); close() }}>
      <h1 id={heading}>{props.accountName ? t('Reset the Codex limits of {account}?', { account: props.accountName }) : t('Reset your Codex limits?')}</h1>
      <p>{t('This uses one reset and resets your current Codex usage limits now. This cannot be undone.')}</p>
      <p>{t('Using it also changes when your limits next reset.')}</p>
      {credits && (
        <p className="muted">
          {t('{before} left → {after} after this', { before: credits.available, after: credits.available - 1 })}
          {credits.expiresAt !== null && credits.expiresAt > now && t(' (earliest expires in {time})', { time: untilText(credits.expiresAt, now) })}
        </p>
      )}
      <footer>
        <button type="button" autoFocus onClick={close}>{t('Cancel')}</button>
        <button
          type="button"
          className="primary"
          // A try again asks for the same attempt, so it needs no reset left to spend.
          disabled={(!credits && !props.again) || typeof who !== 'string'}
          onClick={() => {
            if (typeof who !== 'string') return
            close()
            void spendOne(props.account, who, !!props.again)
          }}
        >
          {t('Use reset')}
        </button>
      </footer>
    </dialog>
  )
}
