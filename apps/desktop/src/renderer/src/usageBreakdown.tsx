// The usage breakdown: what each session, project folder or model used, as the same use would cost
// on the API, counted from the agents' records on this computer and on the machines sessions run on.
// Opened from the usage panel; the records are read only while it is open.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { usageBreakdown, USAGE_PRICES_DATE, type UsageBreakdownAnswer, type UsageGroupBy, type UsageMachine } from '@oyakata/core'
import { dateLocale, sentences, t } from './i18n'
import { machineLabel, machineOf } from './moveSends'
import { agoText } from './usage'

type Period = '24h' | '7d' | '30d'

const PERIODS: { id: Period; label: () => string }[] = [
  { id: '24h', label: () => t('Past 24 hours') },
  { id: '7d', label: () => t('Past 7 days') },
  { id: '30d', label: () => t('Past 30 days') },
]

const GROUPS: { id: UsageGroupBy; label: () => string }[] = [
  { id: 'session', label: () => t('Session') },
  { id: 'project', label: () => t('Project') },
  { id: 'model', label: () => t('Model') },
]

/** Asked again this often while the records are being read, and after. */
const ASK_READING_MS = 1_000
const ASK_READ_MS = 15_000

/**
 * Where a period starts. Days older than two are known as whole days only, so 7 and 30 days start
 * at the start of a day: today and the 6 (or 29) days before it.
 */
export function periodStart(period: Period, now: number): number {
  if (period === '24h') return now - 24 * 3_600_000
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() - (period === '7d' ? 6 : 29))
  return day.getTime()
}

export function costText(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01'
  return usd >= 10 ? `$${Math.round(usd).toLocaleString('en-US')}` : `$${usd.toFixed(2)}`
}

export function tokenText(n: number): string {
  // One decimal under ten: 3.5M, 12M.
  const short = (v: number) => String(v < 10 ? Number(v.toFixed(1)) : Math.round(v))
  if (n >= 1e9) return `${short(n / 1e9)}B`
  if (n >= 1e6) return `${short(n / 1e6)}M`
  if (n >= 1e3) return `${short(n / 1e3)}K`
  return String(n)
}

function machineText({ machine, countedAt, counting }: UsageMachine, now: number): string {
  const name = machineLabel(machine)
  if (counting) return t('{machine}: counting…', { machine: name })
  return countedAt ? t('{machine}: counted {ago}', { machine: name, ago: agoText(countedAt, now) }) : t('{machine}: not counted yet', { machine: name })
}

export function UsageBreakdown(props: { onClose: () => void; onOpenSession: (id: string) => void; sessionIds: ReadonlySet<string> }) {
  const [period, setPeriod] = useState<Period>('7d')
  const [by, setBy] = useState<UsageGroupBy>('session')
  const [answer, setAnswer] = useState<(UsageBreakdownAnswer & { period: Period }) | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const dialog = useRef<HTMLElement>(null)

  // The records are read while it is open, and no longer.
  useEffect(() => {
    window.oyakata.openUsageBreakdown()
    return () => window.oyakata.closeUsageBreakdown()
  }, [])
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const at = Date.now()
      const next = await window.oyakata.usageBreakdown(periodStart(period, at)).catch(() => null)
      if (stop) return
      setAnswer(next && { ...next, period })
      setNow(at)
      timer = setTimeout(() => void ask(), !next || next.progress.reading || next.machines.some((m) => m.counting) ? ASK_READING_MS : ASK_READ_MS)
    }
    void ask()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [period])

  // As the settings: Esc closes it and goes no further; the keyboard stays inside while it is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      props.onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [props.onClose])
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    return () => {
      const now = document.activeElement
      if (back?.isConnected && (!now || now === document.body || now.closest('.modal-backdrop'))) back.focus()
    }
  }, [])
  const keepTabInside = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button, [tabindex]') ?? [])].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0)
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const last = stops.length - 1
    if (e.shiftKey ? at <= 0 : at === last) {
      e.preventDefault()
      stops[e.shiftKey ? last : 0]!.focus()
    }
  }

  const { rows, totalUsd } = usageBreakdown(answer?.conversations ?? [], by)
  // Told for the period it was asked for: another one just chosen is not known yet.
  const progress = answer?.period === period ? answer.progress : undefined
  const machines = answer?.machines ?? []
  const reading = !progress || progress.reading || machines.some((m) => m.counting)
  const open = (id: string | undefined) => {
    if (!id || !props.sessionIds.has(id)) return
    props.onOpenSession(id)
    props.onClose()
  }

  return (
    <div className="modal-backdrop centered" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <section ref={dialog} className="modal usage-breakdown" role="dialog" aria-modal="true" aria-labelledby="usage-breakdown-title" tabIndex={-1} onKeyDown={keepTabInside}>
        <header className="modal-head">
          <h1 id="usage-breakdown-title">{t('Usage breakdown')}</h1>
          <span className="usage-switch" role="group" aria-label={t('Period')}>
            {PERIODS.map((p) => (
              <button key={p.id} className={period === p.id ? 'on' : ''} aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>
                {p.label()}
              </button>
            ))}
          </span>
          <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={props.onClose}>
            ×
          </button>
        </header>
        <p className="usage-breakdown-note">
          {sentences(machines.length
            ? t("From the conversation records on this computer and on the machines your sessions run on. Usage on other computers or on the web is not included, and it can be lower than the agents' own figures.")
            : window.oyakata.platform === 'win32'
            ? t("From the conversation records on this computer. Usage in WSL, on other computers or on the web is not included, and it can be lower than the agents' own figures.")
            : t("From the conversation records on this computer. Usage on other computers or on the web is not included, and it can be lower than the agents' own figures."),
          reading ? t('If you close this now, counting continues from here next time.') : t('Updated {ago}.', { ago: agoText(progress.readAt, now) }))}
        </p>
        {machines.length > 0 && <p className="usage-breakdown-note usage-breakdown-machines">{machines.map((m) => machineText(m, now)).join(' · ')}</p>}
        <div className="usage-breakdown-bar">
          <span className="usage-switch" role="group" aria-label={t('Group by')}>
            {GROUPS.map((g) => (
              <button key={g.id} className={by === g.id ? 'on' : ''} aria-pressed={by === g.id} onClick={() => setBy(g.id)}>
                {g.label()}
              </button>
            ))}
          </span>
          <span className={reading ? 'usage-breakdown-reading' : 'usage-breakdown-counted'} role="status">
            {!reading ? t('All of this period is counted') : progress?.reading && progress.total > 0 ? t('Reading the records… {done} of {total}', { done: progress.done, total: progress.total }) : t('Reading the records…')}
          </span>
          <span className="usage-breakdown-total">{t(reading ? 'Total so far {cost} estimated API cost' : 'Total {cost} estimated API cost', { cost: costText(totalUsd) })}</span>
        </div>
        <div className="usage-breakdown-table" role="table" aria-label={t('Usage breakdown')}>
          <div className="usage-breakdown-row head" role="row">
            <span role="columnheader">{GROUPS.find((g) => g.id === by)!.label()}</span>
            <span role="columnheader">{t('Share')}</span>
            <span role="columnheader" className="num">{t('Estimated cost')}</span>
            <span role="columnheader" className="num">{t('Tokens')}</span>
            <span role="columnheader" className="num">{t('Last used')}</span>
          </div>
          {rows.map((r) => {
            const opens = !!r.sessionId && props.sessionIds.has(r.sessionId)
            const folder = by === 'project' ? r.detail : r.cwd
            const detail = [by === 'session' ? r.detail : '', folder && machineOf(folder)?.label].filter(Boolean).join(' · ')
            return (
              <div
                key={r.key}
                className={`usage-breakdown-row ${opens ? 'opens' : ''}`}
                role="row"
                data-vendor={r.vendor}
                tabIndex={opens ? 0 : undefined}
                title={opens ? t('Open this session') : undefined}
                onClick={() => open(r.sessionId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    open(r.sessionId)
                  }
                }}
              >
                <span role="cell" className="usage-breakdown-name">
                  {r.vendor && <span className="usage-dot" aria-hidden="true" />}
                  <span>
                    <span className="label" title={by === 'project' ? r.detail : undefined}>{r.label || (by === 'model' ? t('Model not recorded') : t('Unknown folder'))}</span>
                    {detail && <span className="detail">{detail}</span>}
                  </span>
                </span>
                <span role="cell">
                  {r.share !== undefined ? (
                    <span className="usage-meter" aria-label={`${Math.round(r.share * 100)}%`}>
                      <span className="usage-fill" style={{ width: `${Math.max(1, r.share * 100)}%` }} />
                    </span>
                  ) : (
                    <span className="usage-breakdown-unpriced">{t('Not in the total or the share')}</span>
                  )}
                </span>
                <span role="cell" className="num">
                  {r.costUsd !== undefined ? costText(r.costUsd) : r.unpublished ? t('Price not published') : t('No price')}
                  {r.partlyUnpriced && <span className="usage-breakdown-part" title={t('Some of it has no price and is not in this cost')}>*</span>}
                </span>
                <span role="cell" className="num">{tokenText(r.tokens)}</span>
                <span role="cell" className="num">{r.lastAt ? agoText(r.lastAt, now) : ''}</span>
              </div>
            )
          })}
          {!reading && rows.length === 0 && <p className="usage-breakdown-empty">{t('Nothing was used in this time.')}</p>}
        </div>
        <p className="usage-breakdown-foot">
          {t("Antigravity's prices are not published, so its use is counted in tokens only. Grok Build is not counted: its records do not keep what each request used.")}
        </p>
        <p className="usage-breakdown-foot">
          {t('Not a subscription bill: what the same use would cost on the API, at the public prices of {date}.', { date: new Date(USAGE_PRICES_DATE + 'T00:00:00').toLocaleDateString(dateLocale()) })}
        </p>
      </section>
    </div>
  )
}
