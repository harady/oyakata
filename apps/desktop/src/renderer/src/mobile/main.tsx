// The page Oyakata serves to a phone (see src/main/mobile.ts): the sessions, as
// they are in the app. Opened once with a pairing code (`#pair=…` in the
// address, from the QR code in Settings → Phone), it keeps the token it gets for
// it and sends it with every request; it never uses cookies.

import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { STATUS_SHORT_LABEL, type MobileSession, type MobileSnapshot } from '@oyakata/core'
import { AgentMark, STATUS_ICON } from '../agentMark'
import { setLanguage, t } from '../i18n'
import '../styles.css'
import './mobile.css'

const TOKEN_KEY = 'oyakata-phone-token'

function savedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function saveToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Kept for this visit only.
  }
}

/** Trades the pairing code in the address for this phone's token, and takes the code out of the address. */
async function pairFromAddress(): Promise<string | null> {
  const code = /(?:^|[#&])pair=([A-Za-z0-9_-]+)/.exec(location.hash)?.[1]
  if (!code) return null
  history.replaceState(null, '', location.pathname)
  const res = await fetch('/api/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: phoneName() }),
  })
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`)
  const { token } = (await res.json()) as { token: string }
  saveToken(token)
  return token
}

/** A short name for this phone, for the list of paired phones on the computer. */
function phoneName(): string {
  const ua = navigator.userAgent
  const device = /iPhone|iPad|Android|Pixel|Galaxy/.exec(ua)?.[0] ?? 'Phone'
  const browser = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : ''
  return [device, browser].filter(Boolean).join(' ')
}

type Phase = { kind: 'pairing' } | { kind: 'unpaired'; error?: string } | { kind: 'live'; snapshot: MobileSnapshot | null; connected: boolean }

function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'pairing' })

  useEffect(() => {
    let stopped = false
    let abort: AbortController | null = null
    // Follows the app: one JSON object a line, the sessions each time they change. Reconnects
    // after a break; a token the app no longer knows (the phone was removed) unpairs.
    const follow = async (token: string) => {
      let wait = 1000
      while (!stopped) {
        abort = new AbortController()
        try {
          const res = await fetch('/api/events', { headers: { authorization: `Bearer ${token}` }, signal: abort.signal })
          if (res.status === 401) {
            saveToken(null)
            setPhase({ kind: 'unpaired' })
            return
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          wait = 1000
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
          let buffer = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += value
            let at: number
            while ((at = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, at)
              buffer = buffer.slice(at + 1)
              const message = JSON.parse(line) as { kind: string; snapshot?: MobileSnapshot }
              if (message.kind === 'snapshot' && message.snapshot) {
                setLanguage(message.snapshot.language)
                setPhase({ kind: 'live', snapshot: message.snapshot, connected: true })
              }
            }
          }
        } catch {
          if (stopped) return
        }
        setPhase((p) => (p.kind === 'live' ? { ...p, connected: false } : { kind: 'live', snapshot: null, connected: false }))
        await new Promise((r) => setTimeout(r, wait))
        wait = Math.min(wait * 2, 15_000)
      }
    }
    void (async () => {
      let token: string | null = null
      try {
        token = (await pairFromAddress()) ?? savedToken()
      } catch (e) {
        setPhase({ kind: 'unpaired', error: e instanceof Error ? e.message : String(e) })
        return
      }
      if (!token) return setPhase({ kind: 'unpaired' })
      setPhase({ kind: 'live', snapshot: null, connected: false })
      await follow(token)
    })()
    return () => {
      stopped = true
      abort?.abort()
    }
  }, [])

  return (
    <div className="phone">
      <header className="phone-head">
        <span className="phone-title">Oyakata</span>
        {phase.kind === 'live' && <span className={`phone-link ${phase.connected ? 'on' : ''}`}>{phase.connected ? t('Connected') : t('Reconnecting…')}</span>}
      </header>
      {phase.kind === 'pairing' && <p className="phone-note">{t('Pairing…')}</p>}
      {phase.kind === 'unpaired' && (
        <div className="phone-note">
          {phase.error && <p className="warn">{phase.error}</p>}
          <p>{t('This phone is not paired. On the computer, open Oyakata, Settings, Phone, and scan the pairing code shown there.')}</p>
        </div>
      )}
      {phase.kind === 'live' && phase.snapshot && <SessionList sessions={phase.snapshot.sessions} />}
    </div>
  )
}

function SessionList(props: { sessions: readonly MobileSession[] }) {
  if (props.sessions.length === 0) return <p className="phone-note">{t('No sessions.')}</p>
  return (
    <ul className="phone-sessions">
      {props.sessions.map((s) => (
        <li key={s.id} className={`phone-session ${s.unread ? 'unread' : ''}`} data-vendor={s.vendor}>
          <AgentMark vendor={s.vendor} size={18} />
          <span className="ps-text">
            <span className="ps-title">{s.title}</span>
            <span className="ps-detail">
              {s.agent} · {s.folder}
            </span>
          </span>
          <span className={`status st-${s.status}`}>
            <span className="st-icon" aria-hidden="true">
              {STATUS_ICON[s.status]}
            </span>
            {t(STATUS_SHORT_LABEL[s.status])}
          </span>
        </li>
      ))}
    </ul>
  )
}

// The phone's own light or dark.
const dark = matchMedia('(prefers-color-scheme: dark)')
const theme = () => document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light')
theme()
dark.addEventListener('change', theme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
