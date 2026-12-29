// Settings → Phone: open Oyakata on a phone. Step by step, top to bottom: open
// the page (on this computer only), have Tailscale serve it in the tailnet,
// pair a phone with a QR code, and see or remove the phones paired. Where a relay is set up on
// this computer (see relay.ts in main), the phone can reach the page through it too.

import { useCallback, useEffect, useState } from 'react'
import { relayInviteUrl, updateSettings, type AppSettings, type AppState } from '@oyakata/core'
import qrcode from 'qrcode-generator'
import type { MobileDevice, MobilePairing, MobileStatus, RelayStatus, TailscaleState } from '../../shared/api'
import { dateLocale, sentences, t } from './i18n'
import { useForAWhile } from './forAWhile'
import { KeepAwakeSetting } from './keepAwake'
import { phonePageProblem } from './ownWords'
import { SettingRow, SwitchRow } from './settingRow'

type Update = (fn: (s: AppState) => AppState) => void

export function PhoneGroup(props: { settings: AppSettings | undefined; update: Update }) {
  const on = props.settings?.mobile === true
  const [status, setStatus] = useState<MobileStatus | null>(null)
  const [tailscale, setTailscale] = useState<TailscaleState | null>(null)
  const [devices, setDevices] = useState<MobileDevice[]>([])
  const [relay, setRelay] = useState<RelayStatus | null>(null)
  const relayOn = props.settings?.mobileRelay === true
  const [pairing, setPairing] = useState<MobilePairing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The phone whose name is being typed.
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  // Who is connected, and when each was last seen, stay true while this page is open.
  useEffect(() => {
    const timer = setInterval(() => void window.oyakata.mobileDevices().then(setDevices), 10_000)
    return () => clearInterval(timer)
  }, [])

  const look = useCallback(() => {
    void window.oyakata.mobileStatus().then(setStatus)
    void window.oyakata.tailscaleState().then(setTailscale)
    void window.oyakata.mobileDevices().then(setDevices)
    void window.oyakata.relayStatus().then(setRelay)
  }, [])
  // Back at the window, perhaps from installing Tailscale or signing in to it: look at it again.
  useEffect(() => {
    const again = () => void window.oyakata.tailscaleState().then(setTailscale)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])
  useEffect(() => {
    look()
    const offRelay = window.oyakata.onRelayStatus(setRelay)
    // A phone just paired: its QR code is done with.
    const offDevices = window.oyakata.onMobileDevices(() => {
      setPairing(null)
      void window.oyakata.mobileDevices().then(setDevices)
      void window.oyakata.mobileStatus().then(setStatus)
    })
    return () => {
      offRelay()
      offDevices()
    }
  }, [look])

  const toggle = async (next: boolean) => {
    props.update((s) => updateSettings(s, { mobile: next }))
    setBusy(true)
    setStatus(await window.oyakata.mobileOpen(next))
    if (!next) setPairing(null)
    setTailscale(await window.oyakata.tailscaleState())
    setBusy(false)
  }
  const serve = async (next: boolean) => {
    setBusy(true)
    setError('')
    const r = await window.oyakata.tailscaleServe(next)
    if (!r.ok) setError(r.error ?? '')
    setTailscale(await window.oyakata.tailscaleState())
    setBusy(false)
  }
  const chooseRelay = async (next: boolean) => {
    props.update((s) => updateSettings(s, { mobileRelay: next }))
    setRelay(await window.oyakata.relayUse(next))
  }
  const pair = async () => setPairing(await window.oyakata.mobilePair())
  // Through the relay while it is connected (the phone then reaches it from anywhere), else through Tailscale.
  const invite = relayOn && relay?.state === 'connected' ? relay.invite : undefined
  const pairUrl = (code: string) => (invite ? relayInviteUrl({ ...invite, code }) : tailscale?.url ? `${tailscale.url}#pair=${code}` : null)
  const canPair = !!invite || !!tailscale?.url
  const pairingUrl = pairing ? pairUrl(pairing.code) : null

  return (
    <>
      <h2>{t('Phone')}</h2>
      <p className="hint">{t('See your sessions on your phone, from its browser. Kept on its home screen, it opens like an app.')}</p>
      <SwitchRow data-setting="phone" tabIndex={-1} name={t('Open Oyakata on the phone')}
        state={on && status?.error && <p className="hint setting-note warn" role="alert">{phonePageProblem(status.error, t)}</p>}
        note={t('Served on this computer only; the phone reaches it through Tailscale, in your own tailnet. When off, nothing is served.')}
        checked={on} disabled={busy} onChange={(next) => void toggle(next)} />
      {on && status?.open && (
        <>
          <TailscaleRow tailscale={tailscale} busy={busy} error={error} onServe={(next) => void serve(next)} />
          {relay?.configured && (
            <SwitchRow data-setting="phone-relay" name={t('Relay')} says={t('Reach it through the relay too')}
              state={relayOn && <RelayLine relay={relay} />}
              note={t('The phone reaches this computer from anywhere, through the relay set up on it. What passes is encrypted between the phone and this computer; the relay cannot read it.')}
              checked={relayOn} onChange={(next) => void chooseRelay(next)} />
          )}
          {pairing && pairingUrl ? (
            <SettingRow name={t('Pair a phone')} below={<PairingCode url={pairingUrl} expiresAt={pairing.expiresAt} onExpired={() => setPairing(null)} />} />
          ) : (
            <SettingRow name={t('Pair a phone')}
              note={invite
                ? t('A QR code to scan with the phone’s camera, once, within 10 minutes. It opens the page through the relay.')
                : tailscale?.url
                  ? t('A QR code to scan with the phone’s camera, once, within 10 minutes.')
                  : relayOn
                    ? t('Connect to the relay or serve it over Tailscale first.')
                    : t('Serve it over Tailscale first.')}>
              <button disabled={!canPair} onClick={() => void pair()}>
                {t('Show a pairing code')}
              </button>
            </SettingRow>
          )}
          <SettingRow name={t('Paired devices')} note={devices.length === 0 ? t('None yet.') : undefined}
            state={status.removalUnsaved && <p className="hint setting-note warn" role="alert">{t('A device was removed, but that could not be saved yet. Oyakata keeps trying; until it is saved, leave the app open.')}</p>}
            below={devices.length > 0 ? (
              <ul className="mobile-devices">
                {devices.map((d) => (
                  <li key={d.id}>
                    {renaming?.id === d.id ? (
                      <input className="md-rename" autoFocus value={renaming.name} aria-label={t('Name of this device')} maxLength={60}
                        onChange={(e) => setRenaming({ id: d.id, name: e.currentTarget.value })}
                        onBlur={() => {
                          // Only a name that was changed is kept as typed: one left as it was still follows the phone's own.
                          const typed = renaming.name.trim()
                          if (typed && typed !== d.name) void window.oyakata.renameMobileDevice(d.id, typed)
                          setRenaming(null)
                        }}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }} />
                    ) : (
                      <button type="button" className="md-name" title={t('Rename')} onClick={() => setRenaming({ id: d.id, name: d.name })}>{d.name}</button>
                    )}
                    <span className="hint md-when">
                      {t('Paired {date}', { date: new Date(d.createdAt).toLocaleDateString(dateLocale()) })}
                      {d.connected ? ` · ${t('Connected')}` : d.lastSeenAt ? ` · ${t('last seen {date}', { date: new Date(d.lastSeenAt).toLocaleString(dateLocale()) })}` : ''}
                    </span>
                    <button className="link" onClick={() => void window.oyakata.removeMobileDevice(d.id)}>
                      {t('Remove')}
                    </button>
                  </li>
                ))}
              </ul>
            ) : undefined} />
          {devices.length > 0 && <p className="hint setting-note">{t('Each browser that pairs is listed on its own.')}</p>}
          {/* A computer asleep cannot be reached from the phone: the same setting as under General. */}
          <KeepAwakeSetting settings={props.settings} update={props.update} />
        </>
      )}
    </>
  )
}

/** The relay's connection, and why it is not connected when it says. */
function RelayLine(props: { relay: RelayStatus }) {
  const r = props.relay
  if (r.state === 'error') {
    return (
      <p className="hint setting-note warn" role="alert" data-relay-state="error">
        {t(r.error ?? 'The relay could not be reached.')}
      </p>
    )
  }
  const line =
    r.state === 'connected'
      ? r.phones
        ? t('Connected to the relay. Phones through it now: {n}', { n: r.phones })
        : t('Connected to the relay.')
      : r.state === 'connecting'
        ? r.error
          ? sentences(t('Connecting to the relay…'), t(r.error))
          : t('Connecting to the relay…')
        : ''
  return line ? (
    <p className="hint setting-note" data-relay-state={r.state}>
      {line}
    </p>
  ) : null
}

/** Where Tailscale stands, and the one thing to do next. */
function TailscaleRow(props: { tailscale: TailscaleState | null; busy: boolean; error: string; onServe: (on: boolean) => void }) {
  const ts = props.tailscale
  const ready = ts?.installed && ts.running && ts.httpsReady
  const note = !ts ? t('Checking…')
    : !ts.installed ? t('Tailscale is not installed. Install it on this computer and on the phone, signed in with the same account.')
      : !ts.running ? t('Tailscale is not running on this computer. Start it and sign in.')
        : !ts.httpsReady ? t('The phone’s browser needs HTTPS. Once it is on, this computer’s name in Tailscale appears in public certificate logs and cannot be taken out again. If your real name or the like is in it, change it first, under Machines in Tailscale’s admin console. Then turn on HTTPS certificates there (DNS, HTTPS Certificates).')
          : ts.url ? <>{t('Served in your tailnet at')} <code className="mobile-url">{ts.url}</code></>
            : t('Only the devices in your tailnet reach it, never the internet.')
  return (
    <SettingRow name={t('Tailscale')} note={ts && !ready ? <>{note} <a href="https://github.com/harady/oyakata/blob/main/docs/phone.md#what-you-need" target="_blank" rel="noreferrer">{t('How to set it up')}</a></> : note}
      state={props.error && <p className="hint setting-note warn" role="alert">{t(props.error)}</p>}>
      {ready && (
        <button disabled={props.busy} onClick={() => props.onServe(!ts.url)}>
          {ts.url ? t('Stop serving') : t('Serve over Tailscale')}
        </button>
      )}
    </SettingRow>
  )
}

/** A pairing code as a QR code, with the time left, and as a link for a computer, which has no camera to scan with. */
function PairingCode(props: { url: string; expiresAt: number; onExpired: () => void }) {
  const [now, setNow] = useState(Date.now())
  const [copied, showCopied] = useForAWhile<true>(1500)
  const { expiresAt, onExpired } = props
  useEffect(() => {
    const timer = setInterval(() => {
      const at = Date.now()
      setNow(at)
      if (at >= expiresAt) onExpired()
    }, 1000)
    return () => clearInterval(timer)
  }, [expiresAt, onExpired])
  const left = Math.max(0, Math.ceil((expiresAt - now) / 60_000))
  return (
    <div className="mobile-pairing">
      <QrCode text={props.url} />
      <p className="hint setting-note">{t('Scan it with the phone’s camera, and open the page. It works once, for {minutes} more minutes.', { minutes: left })}</p>
      <button type="button" className="mobile-copy-link" onClick={() => {
        window.oyakata.copyText(props.url)
        showCopied(true)
      }}>
        {copied ? t('Copied') : t('Copy link')}
      </button>
      <p className="hint setting-note">{t('To open it on another computer of yours, choose View → Open another computer… in its Oyakata and paste this link. Whoever has the link can pair once, so send it only to yourself.')}</p>
    </div>
  )
}

/** A QR code, drawn as one SVG path. */
function QrCode(props: { text: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(props.text)
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
  return (
    <svg className="mobile-qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={t('Pairing code')} data-text={props.text}>
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}
