// Settings → Phone: open Oyakata on a phone. Step by step, top to bottom: open
// the page (on this computer only), have Tailscale serve it in the tailnet,
// pair a phone with a QR code, and see or remove the phones paired. Where a relay is set up on
// this computer (see relay.ts in main), the phone can reach the page through it too.

import { useCallback, useEffect, useState } from 'react'
import { relayInviteUrl, updateSettings, type AppSettings, type AppState } from '@oyakata/core'
import qrcode from 'qrcode-generator'
import type { MobileDevice, MobilePairing, MobileStatus, RelayStatus, TailscaleState } from '../../shared/api'
import { t } from './i18n'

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

  const look = useCallback(() => {
    void window.oyakata.mobileStatus().then(setStatus)
    void window.oyakata.tailscaleState().then(setTailscale)
    void window.oyakata.mobileDevices().then(setDevices)
    void window.oyakata.relayStatus().then(setRelay)
  }, [])
  useEffect(() => {
    look()
    const offRelay = window.oyakata.onRelayStatus(setRelay)
    // A phone just paired: its QR code is done with.
    const offDevices = window.oyakata.onMobileDevices(() => {
      setPairing(null)
      void window.oyakata.mobileDevices().then(setDevices)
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
      <p className="hint">{t('See your sessions on your phone, from its browser. Kept on its home screen, it opens like an app.')}</p>
      <div className="setting" data-setting="phone" tabIndex={-1}>
        <span className="setting-name">{t('Phone')}</span>
        <div className="mobile-step">
          <label className="check">
            <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
            {t('Open Oyakata on the phone')}
          </label>
          <p className="hint setting-note">{t('Served on this computer only; the phone reaches it through Tailscale, in your own tailnet. When off, nothing is served.')}</p>
          {on && status?.error && (
            <p className="hint setting-note warn" role="alert">
              {status.error}
            </p>
          )}
        </div>
      </div>
      {on && status?.open && (
        <>
          <div className="setting">
            <span className="setting-name">{t('Tailscale')}</span>
            <div className="mobile-step">
              <TailscaleStep tailscale={tailscale} busy={busy} onServe={(next) => void serve(next)} />
              {error && (
                <p className="hint setting-note warn" role="alert">
                  {error}
                </p>
              )}
            </div>
          </div>
          {relay?.configured && (
            <div className="setting" data-setting="phone-relay">
              <span className="setting-name">{t('Relay')}</span>
              <div className="mobile-step">
                <label className="check">
                  <input type="checkbox" checked={relayOn} onChange={(e) => void chooseRelay(e.target.checked)} />
                  {t('Reach it through the relay too')}
                </label>
                <p className="hint setting-note">
                  {t('The phone reaches this computer from anywhere, through the relay set up on it. What passes is encrypted between the phone and this computer; the relay cannot read it.')}
                </p>
                {relayOn && <RelayLine relay={relay} />}
              </div>
            </div>
          )}
          <div className="setting">
            <span className="setting-name">{t('Pair a phone')}</span>
            <div className="mobile-step">
              {pairing && pairingUrl ? (
                <PairingCode url={pairingUrl} expiresAt={pairing.expiresAt} onExpired={() => setPairing(null)} />
              ) : (
                <>
                  <button disabled={!canPair} onClick={() => void pair()}>
                    {t('Show a pairing code')}
                  </button>
                  <p className="hint setting-note">
                    {invite
                      ? t('A QR code to scan with the phone’s camera, once, within 10 minutes. It opens the page through the relay.')
                      : tailscale?.url
                        ? t('A QR code to scan with the phone’s camera, once, within 10 minutes.')
                        : relayOn
                          ? t('Connect to the relay or serve it over Tailscale first.')
                          : t('Serve it over Tailscale first.')}
                  </p>
                </>
              )}
            </div>
          </div>
          <div className="setting">
            <span className="setting-name">{t('Paired phones')}</span>
            {devices.length === 0 ? (
              <p className="hint">{t('None yet.')}</p>
            ) : (
              <ul className="mobile-devices">
                {devices.map((d) => (
                  <li key={d.id}>
                    <span className="md-name">{d.name}</span>
                    <span className="hint md-when">
                      {t('Paired {date}', { date: new Date(d.createdAt).toLocaleDateString() })}
                      {d.lastSeenAt ? ` · ${t('last seen {date}', { date: new Date(d.lastSeenAt).toLocaleString() })}` : ''}
                    </span>
                    <button className="link" onClick={() => void window.oyakata.removeMobileDevice(d.id)}>
                      {t('Remove')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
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
          ? `${t('Connecting to the relay…')} ${t(r.error)}`
          : t('Connecting to the relay…')
        : ''
  return line ? (
    <p className="hint setting-note" data-relay-state={r.state}>
      {line}
    </p>
  ) : null
}

/** Where Tailscale stands, and the one thing to do next. */
function TailscaleStep(props: { tailscale: TailscaleState | null; busy: boolean; onServe: (on: boolean) => void }) {
  const ts = props.tailscale
  if (!ts) return <p className="hint setting-note">{t('Checking…')}</p>
  if (!ts.installed) return <p className="hint setting-note">{t('Tailscale is not installed. Install it on this computer and on the phone, signed in with the same account.')}</p>
  if (!ts.running) return <p className="hint setting-note">{t('Tailscale is not running on this computer. Start it and sign in.')}</p>
  if (!ts.httpsReady) {
    return (
      <p className="hint setting-note">
        {t('Turn on HTTPS certificates in Tailscale’s admin console (DNS, HTTPS Certificates): the phone’s browser needs HTTPS. This computer’s name then appears in public certificate logs.')}
      </p>
    )
  }
  if (ts.url) {
    return (
      <>
        <p className="hint setting-note">
          {t('Served in your tailnet at')} <code className="mobile-url">{ts.url}</code>
        </p>
        <button disabled={props.busy} onClick={() => props.onServe(false)}>
          {t('Stop serving')}
        </button>
      </>
    )
  }
  return (
    <>
      <button disabled={props.busy} onClick={() => props.onServe(true)}>
        {t('Serve over Tailscale')}
      </button>
      <p className="hint setting-note">{t('Only the devices in your tailnet reach it, never the internet.')}</p>
    </>
  )
}

/** A pairing code as a QR code, with the time left. */
function PairingCode(props: { url: string; expiresAt: number; onExpired: () => void }) {
  const [now, setNow] = useState(Date.now())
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
