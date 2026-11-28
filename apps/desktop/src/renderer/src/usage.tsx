// The usage bar along the bottom of the window, as in Orca: each signed-in
// agent's share of its subscription limit, and a list with the details.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  currentWindows,
  formatAgo,
  formatResetIn,
  fullestWindow,
  sortUsage,
  usageLevel,
  vendorById,
  vendorCommand,
  type AppState,
  type UsageWindow,
  type VendorId,
  type VendorUsage,
} from '@oyakata/core'
import { useAgentCheck } from './agents'

/** Vendors that offer a way to read usage. */
const USAGE_VENDORS: VendorId[] = ['claude', 'codex']
/** How often the bar asks again on its own. */
const REFRESH_MS = 5 * 60_000

type Show = 'used' | 'left'
const SHOW_KEY = 'oyakata.usageShow'

function loadShow(): Show {
  try {
    return localStorage.getItem(SHOW_KEY) === 'left' ? 'left' : 'used'
  } catch {
    return 'used'
  }
}

const STATE_WORDS: Record<Exclude<VendorUsage['state'], 'ok'>, string> = {
  'signed-out': 'Not signed in',
  'no-limits': 'No limits reported',
  waiting: 'Shows after a reply',
  unavailable: 'Usage unavailable',
}

const STATE_DETAIL: Record<Exclude<VendorUsage['state'], 'ok'>, string> = {
  'signed-out': 'Sign in from a session, then refresh.',
  'no-limits': 'This sign-in reports no subscription limits (an API key, for example).',
  waiting: 'Claude Code reports usage to Oyakata sessions after each reply. Start or continue a Claude session.',
  unavailable: 'The last reading could not be taken.',
}

export function UsageBar(props: { state: AppState }) {
  const claude = useAgentCheck('claude', vendorCommand(props.state.settings, 'claude'))
  const codex = useAgentCheck('codex', vendorCommand(props.state.settings, 'codex'))
  const checks = { claude: claude.check, codex: codex.check } as const
  const codexCommand = codex.check?.installed === false ? '' : vendorCommand(props.state.settings, 'codex')
  const [readings, setReadings] = useState<VendorUsage[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [show, setShowState] = useState<Show>(loadShow)
  const ref = useRef<HTMLDivElement>(null)

  const refresh = useCallback(
    (force: boolean) => {
      setBusy(true)
      void window.oyakata
        .readUsage(codexCommand ? { codex: codexCommand } : {}, force)
        .then(setReadings)
        .finally(() => {
          setBusy(false)
          setNow(Date.now())
        })
    },
    [codexCommand],
  )
  useEffect(() => {
    refresh(false)
    const timer = setInterval(() => refresh(false), REFRESH_MS)
    return () => clearInterval(timer)
  }, [refresh])
  useEffect(() => window.oyakata.onUsage(setReadings), [])
  // Reset times count down.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [open])

  const setShow = (s: Show) => {
    setShowState(s)
    try {
      localStorage.setItem(SHOW_KEY, s)
    } catch {
      // Remembered for this window only.
    }
  }

  // One entry per vendor that is installed (or not known to be missing).
  const shown: VendorUsage[] = USAGE_VENDORS.flatMap((vendor) => {
    const check = checks[vendor as 'claude' | 'codex']
    if (check?.installed === false) return []
    const reading = readings.find((r) => r.vendor === vendor)
    if (check?.signIn === 'signed-out') return [{ vendor, state: 'signed-out', windows: [], readAt: reading?.readAt ?? now }]
    return [reading ?? { vendor, state: vendor === 'claude' ? 'waiting' : 'unavailable', windows: [], readAt: now }]
  })
  if (shown.length === 0) return null
  const sorted = sortUsage(shown, now)

  return (
    // Along the bottom left, as in Orca.
    <footer className="usage-bar" ref={ref}>
      <button
        className={`usage-summary ${open ? 'on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Subscription usage. Click for details."
        onClick={() => setOpen((o) => !o)}
      >
        {shown.map((u) => (
          <VendorSummary key={u.vendor} usage={u} now={now} show={show} />
        ))}
      </button>
      {open && (
        <div className="usage-panel" role="dialog" aria-label="Usage">
          <div className="usage-panel-head">
            <strong>Usage</strong>
            <span className="usage-switch" role="group" aria-label="Show">
              <button className={show === 'used' ? 'on' : ''} aria-pressed={show === 'used'} onClick={() => setShow('used')}>
                Used
              </button>
              <button className={show === 'left' ? 'on' : ''} aria-pressed={show === 'left'} onClick={() => setShow('left')}>
                Left
              </button>
            </span>
            <button className="mini" disabled={busy} onClick={() => refresh(true)} title="Read the usage again now">
              {busy ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {sorted.map((u) => (
            <VendorDetail key={u.vendor} usage={u} now={now} show={show} />
          ))}
        </div>
      )}
    </footer>
  )
}

const shownPercent = (w: UsageWindow, show: Show) => Math.round(show === 'used' ? w.usedPercent : 100 - w.usedPercent)

function Meter(props: { window: UsageWindow; show: Show; small?: boolean }) {
  const { window: w, show } = props
  return (
    <span className={`usage-meter ${props.small ? 'small' : ''} lv-${usageLevel(w.usedPercent)}`} aria-hidden="true">
      <span style={{ width: `${show === 'used' ? w.usedPercent : 100 - w.usedPercent}%` }} />
    </span>
  )
}

/** The bar's part for one vendor: name, then each window as a small meter and a share. */
function VendorSummary(props: { usage: VendorUsage; now: number; show: Show }) {
  const { usage: u, now, show } = props
  const label = vendorById(u.vendor).label
  const windows = currentWindows(u, now)
  const top = fullestWindow(u, now)
  const warn = top && usageLevel(top.usedPercent) !== 'normal'
  return (
    <span className={`usage-vendor ${warn ? 'warn' : ''}`} data-vendor={u.vendor}>
      <span className="usage-dot" aria-hidden="true" />
      <span className="usage-name">{label}</span>
      {u.state === 'ok' || (u.state === 'unavailable' && windows.length > 0) ? (
        windows.length > 0 ? (
          windows.map((w) => (
            <span key={w.label} className={`usage-win ${w === top ? 'top' : ''} ${u.state !== 'ok' ? 'stale' : ''}`}>
              <span className="usage-win-label">{w.label}</span>
              <Meter window={w} show={show} small />
              <span className={`usage-pct lv-${usageLevel(w.usedPercent)}`}>
                {usageLevel(w.usedPercent) !== 'normal' && show === 'used' ? '! ' : ''}
                {shownPercent(w, show)}%{show === 'left' ? ' left' : ''}
              </span>
            </span>
          ))
        ) : (
          <span className="usage-note">Reset since last reading</span>
        )
      ) : (
        <span className="usage-note">{STATE_WORDS[u.state as Exclude<VendorUsage['state'], 'ok'>]}</span>
      )}
    </span>
  )
}

/** One vendor in the list: plan, when read, and each window with its reset time. */
function VendorDetail(props: { usage: VendorUsage; now: number; show: Show }) {
  const { usage: u, now, show } = props
  const windows = currentWindows(u, now)
  const gone = u.windows.length - windows.length
  return (
    <section className="usage-card" data-vendor={u.vendor}>
      <div className="usage-card-head">
        <span className="usage-dot" aria-hidden="true" />
        <strong>{vendorById(u.vendor).label}</strong>
        {u.plan && <span className="usage-plan">{u.plan}</span>}
        {(u.state === 'ok' || u.state === 'unavailable') && u.windows.length > 0 && (
          <span className="usage-read">Read {formatAgo(u.readAt, now)}</span>
        )}
      </div>
      {u.state !== 'ok' && (
        <p className="usage-state">
          {STATE_WORDS[u.state as Exclude<VendorUsage['state'], 'ok'>]}. {u.detail ?? STATE_DETAIL[u.state as Exclude<VendorUsage['state'], 'ok'>]}
        </p>
      )}
      {windows.map((w) => (
        <div key={w.label} className={`usage-row ${u.state !== 'ok' ? 'stale' : ''}`}>
          <span className="usage-row-label">{w.label}</span>
          <Meter window={w} show={show} />
          <span className={`usage-pct lv-${usageLevel(w.usedPercent)}`}>
            {shownPercent(w, show)}% {show === 'used' ? 'used' : 'left'}
          </span>
          <span className="usage-reset">{w.resetsAt ? `Resets in ${formatResetIn(w.resetsAt, now)}` : ''}</span>
        </div>
      ))}
      {gone > 0 && u.state === 'ok' && <p className="usage-state">{gone === 1 ? 'A window has' : 'Some windows have'} reset since this reading.</p>}
    </section>
  )
}
