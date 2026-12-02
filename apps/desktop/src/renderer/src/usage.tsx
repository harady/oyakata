// The usage bar along the bottom of the window: each signed-in
// agent's share of its subscription limit, and a list with the details.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  currentWindows,
  formatAgo,
  formatResetIn,
  fullestWindow,
  keepAwakeMode,
  sortUsage,
  usageLevel,
  vendorById,
  vendorCommand,
  type AppState,
  type UsageWindow,
  type VendorId,
  type VendorUsage,
} from '@oyakata/core'
import { MenuItem, MenuList, menuKeys, useAgentCheck } from './agents'
import { currentLanguage, t } from './i18n'
import { KeepAwakeChip } from './keepAwake'

/** Vendors that offer a way to read usage. */
const USAGE_VENDORS: VendorId[] = ['claude', 'codex', 'grok']
/** How often the bar asks again on its own. */
const REFRESH_MS = 5 * 60_000

type Show = 'used' | 'left'
type UsageDisplay = 'detailed' | 'compact'
const SHOW_KEY = 'oyakata.usageShow'
const DISPLAY_KEY = 'oyakata.usageDisplay'
const visibilityKey = (vendor: VendorId) => `oyakata.usageHidden.${vendor}`

function loadHidden(): VendorId[] {
  try {
    return USAGE_VENDORS.filter((vendor) => localStorage.getItem(visibilityKey(vendor)) === 'true')
  } catch {
    return []
  }
}

function loadShow(): Show {
  try {
    return localStorage.getItem(SHOW_KEY) === 'left' ? 'left' : 'used'
  } catch {
    return 'used'
  }
}

function loadDisplay(): UsageDisplay {
  try {
    return localStorage.getItem(DISPLAY_KEY) === 'compact' ? 'compact' : 'detailed'
  } catch {
    return 'detailed'
  }
}

const STATE_WORDS: Record<Exclude<VendorUsage['state'], 'ok'>, () => string> = {
  'signed-out': () => t('Not signed in'),
  'no-limits': () => t('No limits reported'),
  waiting: () => t('Shows after a reply'),
  unavailable: () => t('Usage unavailable'),
}

const STATE_DETAIL: Record<Exclude<VendorUsage['state'], 'ok'>, () => string> = {
  'signed-out': () => t('Sign in from a session, then refresh.'),
  'no-limits': () => t('This sign-in reports no subscription limits (an API key, for example).'),
  waiting: () => t('Claude Code reports usage to Oyakata sessions after each reply. Start or continue a Claude session.'),
  unavailable: () => t('The last reading could not be taken.'),
}

export function UsageBar(props: { state: AppState; update: (fn: (s: AppState) => AppState) => void }) {
  const claude = useAgentCheck('claude', vendorCommand(props.state.settings, 'claude'))
  const codex = useAgentCheck('codex', vendorCommand(props.state.settings, 'codex'))
  const grok = useAgentCheck('grok', vendorCommand(props.state.settings, 'grok'))
  const checks: Partial<Record<VendorId, typeof claude.check>> = { claude: claude.check, codex: codex.check, grok: grok.check }
  // The CLIs the bar asks, each only once it is known to be installed (Grok is not shown at all
  // until then). Antigravity is not asked: its CLI is not run in the background (see agentCheck.ts).
  const ask = (vendor: VendorId, installed: boolean | null | undefined) => (installed === false ? '' : vendorCommand(props.state.settings, vendor))
  const commands: Partial<Record<VendorId, string>> = {
    codex: ask('codex', codex.check?.installed),
    // Claude Code is asked only for its plan (its sign-in check's answer); its usage comes from its sessions.
    claude: ask('claude', claude.check?.installed),
    ...(grok.check?.installed ? { grok: ask('grok', true) } : {}),
  }
  const commandsKey = JSON.stringify(commands)
  const [readings, setReadings] = useState<VendorUsage[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [show, setShowState] = useState<Show>(loadShow)
  const [display, setDisplayState] = useState<UsageDisplay>(loadDisplay)
  const [hidden, setHidden] = useState(loadHidden)
  const [menuLeft, setMenuLeft] = useState<number | null>(null)
  const ref = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const beforeMenu = useRef<HTMLElement | null>(null)

  const refresh = useCallback(
    (force: boolean) => {
      setBusy(true)
      void window.oyakata
        .readUsage(JSON.parse(commandsKey) as Partial<Record<VendorId, string>>, force)
        .then(setReadings)
        .finally(() => {
          setBusy(false)
          setNow(Date.now())
        })
    },
    [commandsKey],
  )
  useEffect(() => {
    refresh(false)
    const timer = setInterval(() => refresh(false), REFRESH_MS)
    return () => clearInterval(timer)
  }, [refresh])
  useEffect(() => window.oyakata.onUsage(setReadings), [])
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || USAGE_VENDORS.some((vendor) => event.key === visibilityKey(vendor))) setHidden(loadHidden())
      if (event.key === null || event.key === DISPLAY_KEY) setDisplayState(loadDisplay())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  // Reset times count down.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (menuLeft !== null) menu.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [menuLeft])
  useEffect(() => {
    if (!open && menuLeft === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      if (menuLeft !== null) {
        e.preventDefault()
        e.stopPropagation()
        setMenuLeft(null)
        const previous = beforeMenu.current
        if (previous?.isConnected) previous.focus()
        else ref.current?.focus()
      }
      setOpen(false)
    }
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
      if (!menu.current?.contains(e.target as Node)) setMenuLeft(null)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [open, menuLeft])

  const setShow = (s: Show) => {
    setShowState(s)
    try {
      localStorage.setItem(SHOW_KEY, s)
    } catch {
      // Remembered for this window only.
    }
  }

  const setDisplay = (choice: UsageDisplay) => {
    setDisplayState(choice)
    try {
      localStorage.setItem(DISPLAY_KEY, choice)
    } catch {
      // Remembered for this window only.
    }
  }

  const installed = USAGE_VENDORS.filter((vendor) => checks[vendor]?.installed === true)
  const toggleVendor = (vendor: VendorId) => {
    const hide = !hidden.includes(vendor)
    setHidden((current) => (hide ? [...current, vendor] : current.filter((entry) => entry !== vendor)))
    try {
      if (hide) localStorage.setItem(visibilityKey(vendor), 'true')
      else localStorage.removeItem(visibilityKey(vendor))
    } catch {
      // Remembered for this window only.
    }
  }

  // One entry per visible vendor that is installed (or not known to be missing).
  const shown: VendorUsage[] = USAGE_VENDORS.filter((vendor) => !hidden.includes(vendor)).flatMap((vendor) => {
    const check = checks[vendor]
    if (check?.installed === false) return []
    // Grok only once it is known to be here, with a reading.
    if (vendor === 'grok' && (!check?.installed || !readings.some((r) => r.vendor === vendor))) return []
    const reading = readings.find((r) => r.vendor === vendor)
    if (check?.signIn === 'signed-out') return [{ vendor, state: 'signed-out', windows: [], readAt: reading?.readAt ?? now }]
    return [reading ?? { vendor, state: vendor === 'claude' ? 'waiting' : 'unavailable', windows: [], readAt: now }]
  })
  const sorted = sortUsage(shown, now)

  return (
    // Along the bottom: usage on the left, keep awake at the right end.
    <footer
      className="usage-bar"
      ref={ref}
      aria-label={t('Subscription usage')}
      tabIndex={installed.length ? 0 : undefined}
      onContextMenu={(e) => {
        if (!installed.length || menu.current?.contains(e.target as Node)) return
        e.preventDefault()
        if (menuLeft === null) beforeMenu.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const bounds = e.currentTarget.getBoundingClientRect()
        setOpen(false)
        setMenuLeft(Math.max(0, Math.min(e.clientX - bounds.left, bounds.width - 260)))
      }}
    >
      {shown.length > 0 && (
        <button
          className={`usage-summary ${open ? 'on' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={t('Subscription usage. Click for details.')}
          onClick={() => setOpen((o) => !o)}
        >
          {shown.map((u) => (
            <VendorSummary key={u.vendor} usage={u} now={now} show={show} display={display} />
          ))}
        </button>
      )}
      {keepAwakeMode(props.state.settings) !== 'off' && <KeepAwakeChip state={props.state} update={props.update} />}
      {menuLeft !== null && installed.length > 0 && (
        <div
          className="options-menu usage-menu"
          ref={menu}
          role="menu"
          aria-label={t('Subscription usage')}
          style={{ left: menuLeft }}
          onKeyDown={(e) => menuKeys(e.nativeEvent)}
        >
          <MenuList>
            {installed.map((vendor) => (
              <MenuItem key={vendor} label={vendorById(vendor).label} toggle checked={!hidden.includes(vendor)} onPick={() => toggleVendor(vendor)} />
            ))}
          </MenuList>
        </div>
      )}
      {open && shown.length > 0 && (
        <div className="usage-panel" role="dialog" aria-label={t('Usage')}>
          <div className="usage-panel-head">
            <strong>{t('Usage')}</strong>
            <span className="usage-switch" role="group" aria-label={t('Usage display')}>
              <button className={display === 'compact' ? 'on' : ''} aria-pressed={display === 'compact'} onClick={() => setDisplay('compact')}>
                {t('Compact')}
              </button>
              <button className={display === 'detailed' ? 'on' : ''} aria-pressed={display === 'detailed'} onClick={() => setDisplay('detailed')}>
                {t('Detailed')}
              </button>
            </span>
            <span className="usage-switch" role="group" aria-label={t('Show')}>
              <button className={show === 'used' ? 'on' : ''} aria-pressed={show === 'used'} onClick={() => setShow('used')}>
                {t('Used')}
              </button>
              <button className={show === 'left' ? 'on' : ''} aria-pressed={show === 'left'} onClick={() => setShow('left')}>
                {t('Left')}
              </button>
            </span>
            <button className="mini" disabled={busy} onClick={() => refresh(true)} title={t('Read the usage again now')}>
              {busy ? t('Refreshing…') : t('Refresh')}
            </button>
          </div>
          {sorted.map((u) => (
            <VendorDetail key={u.vendor} usage={u} now={now} show={show} display={display} />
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
function VendorSummary(props: { usage: VendorUsage; now: number; show: Show; display: UsageDisplay }) {
  const { usage: u, now, show, display } = props
  const label = vendorById(u.vendor).label
  const all = currentWindows(u, now)
  const top = fullestWindow(u, now)
  // Many windows (Antigravity's groups of models): the bar shows the one with the least left;
  // the list shows them all.
  const windows = top && (display === 'compact' || all.length > 2) ? [top] : all
  const warn = top && usageLevel(top.usedPercent) !== 'normal'
  return (
    <span className={`usage-vendor ${warn ? 'warn' : ''}`} data-vendor={u.vendor}>
      <span className="usage-dot" aria-hidden="true" />
      <span className="usage-name">{label}</span>
      {u.state === 'ok' || (u.state === 'unavailable' && windows.length > 0) ? (
        windows.length > 0 ? (
          windows.map((w) => (
            <span key={w.label} className={`usage-win ${w === top ? 'top' : ''} ${u.state !== 'ok' ? 'stale' : ''}`}>
              <span className="usage-win-label">{windowName(w.label)}</span>
              <Meter window={w} show={show} small />
              <span className={`usage-pct lv-${usageLevel(w.usedPercent)}`}>
                {usageLevel(w.usedPercent) !== 'normal' && show === 'used' ? '! ' : ''}
                {show === 'left' ? t('{percent}% left', { percent: shownPercent(w, show) }) : `${shownPercent(w, show)}%`}
              </span>
            </span>
          ))
        ) : (
          <span className="usage-note">{t('Reset since last reading')}</span>
        )
      ) : (
        <span className="usage-note">{STATE_WORDS[u.state as Exclude<VendorUsage['state'], 'ok'>]()}</span>
      )}
    </span>
  )
}

/** One vendor in the list: plan, when read, and each window with its reset time. */
function VendorDetail(props: { usage: VendorUsage; now: number; show: Show; display: UsageDisplay }) {
  const { usage: u, now, show, display } = props
  const all = currentWindows(u, now)
  const top = display === 'compact' ? fullestWindow(u, now) : null
  const windows = top ? [top] : all
  const gone = u.windows.length - all.length
  return (
    <section className="usage-card" data-vendor={u.vendor}>
      <div className="usage-card-head">
        <span className="usage-dot" aria-hidden="true" />
        <strong>{vendorById(u.vendor).label}</strong>
        {u.plan && <span className="usage-plan">{u.plan}</span>}
        {(u.state === 'ok' || u.state === 'unavailable') && u.windows.length > 0 && (
          <span className="usage-read">{t('Read {ago}', { ago: agoText(u.readAt, now) })}</span>
        )}
      </div>
      {u.state !== 'ok' && (
        <p className="usage-state">
          {t('{state}. {why}', { state: STATE_WORDS[u.state as Exclude<VendorUsage['state'], 'ok'>](), why: u.detail ? t(u.detail) : STATE_DETAIL[u.state as Exclude<VendorUsage['state'], 'ok'>]() })}
        </p>
      )}
      {windows.map((w) => (
        <div key={w.label} className={`usage-row ${u.state !== 'ok' ? 'stale' : ''}`}>
          <span className="usage-row-label">{windowName(w.label)}</span>
          <Meter window={w} show={show} />
          <span className={`usage-pct lv-${usageLevel(w.usedPercent)}`}>
            {show === 'used' ? t('{percent}% used', { percent: shownPercent(w, show) }) : t('{percent}% left', { percent: shownPercent(w, show) })}
          </span>
          <span className="usage-reset">{w.resetsAt ? t('Resets {when} (in {time})', { when: resetWhen(w.resetsAt, now), time: resetText(w.resetsAt, now) }) : ''}</span>
        </div>
      ))}
      {gone > 0 && u.state === 'ok' && <p className="usage-state">{gone === 1 ? t('A window has reset since this reading.') : t('Some windows have reset since this reading.')}</p>}
    </section>
  )
}

/** "5 min ago" from core's formatAgo, in the app's language. */
export function agoText(at: number, now: number): string {
  const text = formatAgo(at, now)
  const m = /^(\d+) (min|h|d) ago$/.exec(text)
  if (!m) return t(text)
  const n = Number(m[1])
  if (m[2] === 'min') return t('{n} min ago', { n })
  if (m[2] === 'h') return t('{n} h ago', { n })
  return t('{n} d ago', { n })
}

/** A window's name in the app's language: "Gemini · Week" has its parts put each. */
function windowName(label: string): string {
  return label
    .split(' · ')
    .map((part) => t(part))
    .join(' · ')
}

/** When a window resets: the day and time within a week ("Sat 11:00"), else the date too. */
function resetWhen(resetsAt: number, now: number): string {
  const locale = currentLanguage() === 'ja' ? 'ja-JP' : 'en-US'
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(resetsAt)
  if (resetsAt - now < 6 * 24 * 3600_000) return `${new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(resetsAt)} ${time}`
  return `${new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' }).format(resetsAt)} ${time}`
}

/** "2d 3h" from core's formatResetIn, in the app's language ("2日 3時間" in Japanese). */
function resetText(resetsAt: number, now: number): string {
  const text = formatResetIn(resetsAt, now)
  if (text === 'now') return t('now')
  if (currentLanguage() !== 'ja') return text
  return text.replace(/(\d+)d/g, '$1日').replace(/(\d+)h/g, '$1時間').replace(/(\d+)m/g, '$1分')
}
