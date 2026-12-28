// The usage bar along the bottom of the window: each signed-in
// agent's share of its subscription limit, and a list with the details.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  accountOfFolder,
  currentWindows,
  formatAgo,
  formatResetIn,
  antigravityBarWindows,
  fullestWindow,
  isHere,
  keepAwakeMode,
  orderVendorsByUse,
  sameAccountFolder,
  usageKey,
  usageLevel,
  vendorAccounts,
  vendorById,
  windowElapsedPercent,
  vendorCommand,
  type AppState,
  type Bot,
  type UsageWindow,
  type VendorId,
  type VendorUsage,
} from '@oyakata/core'
import { MenuItem, MenuList, menuKeys, useAgentCheck } from './agents'
import { firstScreen } from './firstScreen'
import { currentLanguage, t } from './i18n'
import { KeepAwakeChip } from './keepAwake'
import { UsageBreakdown } from './usageBreakdown'
import { setUsageVisible, USAGE_VENDORS, useHiddenUsageVendors } from './usageVisibility'
import { loadItem, saveItem } from './storage'
import { noteUsageReadings, ResetCreditRow } from './resetCredit'

/** How often the bar asks again on its own. */
const REFRESH_MS = 5 * 60_000
/** How many entries have room for all their windows. With more (several accounts, or a fifth agent), each shows its fullest one, and they wrap. */
const ROOM_FOR = 4
/** GitHub Copilot is asked only while it is in use here: a session of it on this computer within this long, the month its allowance is of. */
const IN_USE_MS = 31 * 24 * 60 * 60_000

type Show = 'used' | 'left'
type UsageDisplay = 'detailed' | 'compact'
const SHOW_KEY = 'oyakata.usageShow'
const DISPLAY_KEY = 'oyakata.usageDisplay'

function loadShow(): Show {
  return loadItem(SHOW_KEY) === 'left' ? 'left' : 'used'
}

function loadDisplay(): UsageDisplay {
  return loadItem(DISPLAY_KEY) === 'compact' ? 'compact' : 'detailed'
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

export function UsageBar(props: { state: AppState; bots: readonly Bot[]; update: (fn: (s: AppState) => AppState) => void; onOpenSession: (id: string) => void }) {
  const hidden = useHiddenUsageVendors()
  // A bot's wake limit uses the usual account only, even when its agent is hidden.
  const needed = new Set(props.bots.filter((bot) => !bot.paused && bot.limits.usagePercent > 0).map((bot) => bot.vendor))
  const visibleCommand = (vendor: (typeof USAGE_VENDORS)[number]) =>
    hidden.includes(vendor) && !needed.has(vendor) ? undefined : vendorCommand(props.state.settings, vendor)
  const claude = useAgentCheck('claude', visibleCommand('claude'))
  const codex = useAgentCheck('codex', visibleCommand('codex'))
  const grok = useAgentCheck('grok', visibleCommand('grok'))
  const agy = useAgentCheck('antigravity', visibleCommand('antigravity'), undefined, true)
  const usesCopilot = props.state.sessions.some((s) => s.vendor === 'copilot' && !s.draft && isHere(s.cwd) && Date.now() - (s.lastActiveAt ?? s.createdAt) < IN_USE_MS)
  const checks: Partial<Record<VendorId, typeof claude.check>> = { claude: claude.check, codex: codex.check, grok: grok.check, antigravity: agy.check }
  // A check that gave no answer in time (a busy computer) is run again as the user looks at usage.
  const askAgain = () => {
    for (const agent of [claude, codex, grok, agy]) if (agent.check?.timedOut) agent.recheck()
  }
  // The Antigravity presence check does not run the CLI. The main process gates quota on focus.
  const commands: Partial<Record<VendorId, string>> = {}
  const accounts: Partial<Record<VendorId, string[]>> = {}
  for (const vendor of USAGE_VENDORS) {
    const command = visibleCommand(vendor)
    if (!command) continue
    if (vendor === 'copilot' && !usesCopilot && !needed.has(vendor)) continue
    const installed = checks[vendor]?.installed
    if (installed === false || (!installed && (vendor === 'grok' || vendor === 'antigravity'))) continue
    commands[vendor] = command
    if (hidden.includes(vendor)) continue
    const folders = vendorAccounts(props.state.settings, vendor).map((a) => a.folder)
    if (folders.length) accounts[vendor] = folders
  }
  const asked = JSON.stringify([commands, accounts, hidden])
  const [readings, setReadingsHere] = useState<VendorUsage[]>([])
  const setReadings = useCallback((list: VendorUsage[]) => {
    setReadingsHere(list)
    noteUsageReadings(list)
  }, [])
  /** How many changes to the readings the main process has told of. */
  const told = useRef(0)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [breakdown, setBreakdown] = useState(false)
  const [show, setShowState] = useState<Show>(loadShow)
  const [display, setDisplayState] = useState<UsageDisplay>(loadDisplay)
  const [menuLeft, setMenuLeft] = useState<number | null>(null)
  const ref = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const beforeMenu = useRef<HTMLElement | null>(null)

  const refresh = useCallback(
    (force: boolean, refreshAgy = false) => {
      const [commands, accounts, hidden] = JSON.parse(asked) as [Partial<Record<VendorId, string>>, Partial<Record<VendorId, string[]>>, VendorId[]]
      setBusy(true)
      const before = told.current
      void window.oyakata
        .readUsage(commands, force, refreshAgy, accounts, hidden)
        // A change told of meanwhile is newer: an answer sent just before it can arrive after it.
        .then((list) => { if (told.current === before) setReadings(list) })
        .finally(() => {
          setBusy(false)
          setNow(Date.now())
        })
    },
    [asked, setReadings],
  )
  // As the app opens, the first reading waits for the first screen, as the checks do (see firstScreen.ts).
  useEffect(() => firstScreen.after(() => {
    refresh(false)
    const timer = setInterval(() => refresh(false), REFRESH_MS)
    const onFocus = () => refresh(false)
    const onVisibility = () => {
      if (!document.hidden) refresh(false)
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }), [refresh])
  useEffect(() => window.oyakata.onUsage((list) => {
    told.current++
    setReadings(list)
  }), [setReadings])
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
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
    // The question a reset asks opens over the window from inside the list, which stays open behind it.
    const inQuestion = (e: Event) => e.target instanceof Element && !!e.target.closest('.reset-credit-ask')
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || inQuestion(e)) return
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
      if (inQuestion(e)) return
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
    saveItem(SHOW_KEY, s)
  }

  const setDisplay = (choice: UsageDisplay) => {
    setDisplayState(choice)
    saveItem(DISPLAY_KEY, choice)
  }

  // Keep a hidden entry available to turn back on without probing its sign-in.
  const selectable = USAGE_VENDORS.filter((vendor) => hidden.includes(vendor) || checks[vendor]?.installed === true || (vendor === 'copilot' && usesCopilot))

  // One entry per visible vendor that is installed (or not known to be missing), then one for each of its other accounts.
  const shown: VendorUsage[] = USAGE_VENDORS.filter((vendor) => !hidden.includes(vendor)).flatMap((vendor) => {
    const check = checks[vendor]
    if (check?.installed === false) return []
    // Grok only once it is known to be here, with a reading.
    if (vendor === 'grok' && (!check?.installed || !readings.some((r) => r.vendor === vendor))) return []
    // Copilot only while it is in use here, with a reading.
    if (vendor === 'copilot' && (!usesCopilot || !readings.some((r) => r.vendor === vendor))) return []
    const readingOf = (account?: string) => readings.find((r) => r.vendor === vendor && sameAccountFolder(r.account, account))
    const none = { vendor, state: vendor === 'claude' ? ('waiting' as const) : ('unavailable' as const), windows: [], readAt: now }
    const others = (accounts[vendor] ?? []).map((account): VendorUsage => readingOf(account) ?? { ...none, account })
    const reading = readingOf()
    if (vendor === 'antigravity') return reading ? [reading] : []
    if (check?.signIn === 'signed-out') return [{ vendor, state: 'signed-out', windows: [], readAt: reading?.readAt ?? now }, ...others]
    return [reading ?? none, ...others]
  })
  // Both the bar and the list follow the vendors' use over the last 7 days. The order is worked
  // out when the window starts and when the date changes (on the existing clock tick), then kept,
  // so it does not shuffle while it is being read.
  const orderAt = useRef<{ day: string; order: VendorId[] } | null>(null)
  const day = new Date(now).toDateString()
  if (!orderAt.current || orderAt.current.day !== day) {
    orderAt.current = { day, order: orderVendorsByUse(props.state.sessions, now, USAGE_VENDORS) }
  }
  const order = orderAt.current.order
  shown.sort((a, b) => order.indexOf(a.vendor) - order.indexOf(b.vendor))
  const sorted = shown
  const accountName = (u: VendorUsage) => accountOfFolder(props.state.settings, u.vendor, u.account)?.name
  const many = shown.length > ROOM_FOR

  return (
    // Along the bottom: usage on the left, keep awake at the right end.
    <footer
      className="usage-bar"
      ref={ref}
      aria-label={t('Subscription usage')}
      tabIndex={selectable.length ? 0 : undefined}
      onContextMenu={(e) => {
        if (!selectable.length || menu.current?.contains(e.target as Node)) return
        e.preventDefault()
        if (menuLeft === null) beforeMenu.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const bounds = e.currentTarget.getBoundingClientRect()
        setOpen(false)
        setMenuLeft(Math.max(0, Math.min(e.clientX - bounds.left, bounds.width - 260)))
      }}
    >
      {shown.length > 0 && (
        <button
          className={`usage-summary ${open ? 'on' : ''} ${many ? 'many' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={t('Subscription usage. Click for details.')}
          onClick={() => {
            if (!open && commands.antigravity) refresh(false, true)
            if (!open) askAgain()
            setOpen(!open)
          }}
        >
          {shown.map((u) => (
            <VendorSummary key={usageKey(u.vendor, u.account)} usage={u} account={accountName(u)} now={now} show={show} display={many ? 'compact' : display} />
          ))}
        </button>
      )}
      {keepAwakeMode(props.state.settings) !== 'off' && <KeepAwakeChip state={props.state} update={props.update} />}
      {menuLeft !== null && selectable.length > 0 && (
        <div
          className="options-menu usage-menu"
          ref={menu}
          role="menu"
          aria-label={t('Subscription usage')}
          style={{ left: menuLeft }}
          onKeyDown={(e) => menuKeys(e.nativeEvent)}
        >
          <MenuList>
            {selectable.map((vendor) => (
              <MenuItem key={vendor} label={vendorById(vendor).label} toggle checked={!hidden.includes(vendor)} onPick={() => setUsageVisible(vendor, hidden.includes(vendor))} />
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
            <button
              className="mini"
              disabled={busy}
              onClick={() => {
                askAgain()
                refresh(true)
              }}
              title={t('Read the usage again now')}
            >
              {busy ? t('Refreshing…') : t('Refresh')}
            </button>
          </div>
          {sorted.map((u) => (
            <VendorDetail key={usageKey(u.vendor, u.account)} usage={u} account={accountName(u)} now={now} show={show} display={display} />
          ))}
          <button
            className="usage-breakdown-open"
            aria-haspopup="dialog"
            onClick={() => {
              setOpen(false)
              setBreakdown(true)
            }}
          >
            <span>{t('Usage by session')}</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      )}
      {breakdown && (
        <UsageBreakdown
          onClose={() => setBreakdown(false)}
          onOpenSession={props.onOpenSession}
          sessionIds={new Set(props.state.sessions.filter((s) => !s.archived).map((s) => s.id))}
        />
      )}
    </footer>
  )
}

const shownPercent = (w: UsageWindow, show: Show) => Math.round(show === 'used' ? w.usedPercent : 100 - w.usedPercent)

function Meter(props: { window: UsageWindow; show: Show; now: number; small?: boolean }) {
  const { window: w, show } = props
  // A tick where the window's time has got to: a bar past it is being used faster than time passes. Shown
  // as time left when the bar shows what is left. Not for a window whose length is not known.
  const elapsed = windowElapsedPercent(w, props.now)
  return (
    <span className={`usage-meter ${props.small ? 'small' : ''} lv-${usageLevel(w.usedPercent)}`} aria-hidden="true">
      <span className="usage-fill" style={{ width: `${show === 'used' ? w.usedPercent : 100 - w.usedPercent}%` }} />
      {elapsed !== null && <span className="usage-tick" style={{ left: `${show === 'used' ? elapsed : 100 - elapsed}%` }} />}
    </span>
  )
}

/** The bar's part for one vendor (or one of its other accounts, by name): name, then each window as a small meter and a share. */
function VendorSummary(props: { usage: VendorUsage; account?: string; now: number; show: Show; display: UsageDisplay }) {
  const { usage: u, now, display, show } = props
  const agy = u.vendor === 'antigravity'
  const label = vendorById(u.vendor).label
  const all = currentWindows(u, now)
  const top = fullestWindow(u, now)
  // Many windows (Antigravity's groups of models): the bar shows Gemini's, and a group past normal beside
  // it; the list shows them all.
  const windows = agy ? antigravityBarWindows(u, now) : top && (display === 'compact' || all.length > 2) ? [top] : all
  const lead = agy ? windows[0] : top
  const warn = top && usageLevel(top.usedPercent) !== 'normal'
  return (
    <span className={`usage-vendor ${warn ? 'warn' : ''}`} data-vendor={u.vendor} data-account={props.account}>
      <span className="usage-dot" aria-hidden="true" />
      <span className="usage-name">{label}</span>
      {props.account && <span className="usage-account" title={props.account}>{props.account}</span>}
      {u.state === 'ok' || (u.state === 'unavailable' && windows.length > 0) ? (
        windows.length > 0 ? (
          windows.map((w) => (
            <span key={w.label} className={`usage-win ${w === lead ? 'top' : ''} ${u.state !== 'ok' ? 'stale' : ''}`} title={windowPaceText(w, now, show)}>
              <span className="usage-win-label">{agy ? w.label.split(' · ')[0] : windowName(w.label)}</span>
              <Meter window={w} show={show} now={now} small />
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
function VendorDetail(props: { usage: VendorUsage; account?: string; now: number; show: Show; display: UsageDisplay }) {
  const { usage: u, now, display, show } = props
  const all = currentWindows(u, now)
  const top = display === 'compact' && u.vendor !== 'antigravity' ? fullestWindow(u, now) : null
  const windows = top ? [top] : all
  const gone = u.windows.length - all.length
  const vendor = vendorById(u.vendor)
  const openPage = t('Open the {name} usage page in your browser', { name: vendor.label })
  return (
    <section className="usage-card" data-vendor={u.vendor} data-account={props.account}>
      <div className="usage-card-head">
        <span className="usage-dot" aria-hidden="true" />
        <strong>{vendor.label}</strong>
        {props.account && <span className="usage-account" title={props.account}>{props.account}</span>}
        {u.plan && <span className="usage-plan">{u.plan}</span>}
        {vendor.usageUrl && (
          <button type="button" className="usage-page" aria-label={openPage} title={openPage} onClick={() => window.open(vendor.usageUrl)}>
            ↗
          </button>
        )}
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
          <Meter window={w} show={show} now={now} />
          <span className={`usage-pct lv-${usageLevel(w.usedPercent)}`}>
            {show === 'used' ? t('{percent}% used', { percent: shownPercent(w, show) }) : t('{percent}% left', { percent: shownPercent(w, show) })}
          </span>
          <span className="usage-reset">
            {notStarted(u, w) && t('Starts with your first message')}
            {w.resetsAt ? t('Resets {when} (in {time})', { when: resetWhen(w.resetsAt, now), time: resetText(w.resetsAt, now) }) : ''}
            {elapsedOf(w, now) !== null && `${w.resetsAt ? ' · ' : ''}${t('{percent}% elapsed', { percent: elapsedOf(w, now)! })}`}
          </span>
        </div>
      ))}
      <ResetCreditRow usage={u} accountName={props.account} now={now} />
      {gone > 0 && u.state === 'ok' && <p className="usage-state">{gone === 1 ? t('A window has reset since this reading.') : t('Some windows have reset since this reading.')}</p>}
    </section>
  )
}

/**
 * Whether a window waits for a message to start. Only Claude's five hours are known to: Antigravity
 * says when its own is renewed, not what starts it.
 */
function notStarted(u: VendorUsage, w: UsageWindow): boolean {
  return u.vendor === 'claude' && u.state === 'ok' && w.label === '5h' && w.usedPercent === 0 && w.resetsAt === null
}

/** How much of a window has passed, in whole percent; null when its length is not known. */
function elapsedOf(w: UsageWindow, now: number): number | null {
  const elapsed = windowElapsedPercent(w, now)
  return elapsed === null ? null : Math.round(elapsed)
}

/** What the pointer on a window says: its share, and how much of its time has passed. */
function windowPaceText(w: UsageWindow, now: number, show: Show): string | undefined {
  const elapsed = elapsedOf(w, now)
  if (elapsed === null) return undefined
  const share = show === 'used' ? t('{percent}% used', { percent: shownPercent(w, show) }) : t('{percent}% left', { percent: shownPercent(w, show) })
  return `${share} · ${t('{window}: {percent}% elapsed', { window: windowName(w.label), percent: elapsed })}`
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
