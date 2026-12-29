// Bots on the page: the list of them (kept by the main process, see main/bots.ts), the face each
// is shown with, and the dialog that makes one. Their rows are in the sidebar (sidebar.tsx).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { BOT_NAME_MAX, BOT_PROJECTS_MAX, BOT_ROLE_MAX, BOT_VENDORS, folderName, hasLaunchOptions, vendorById, type Bot, type BotLookAround, type BotStop, type LaunchOptions, type Session, type VendorId } from '@oyakata/core'
import type { BotMemoryHistory, BotWakeInfo } from '../../shared/api'
import { ChipMenu, MenuItem, MenuList, offeredPermissions, SessionOptionsChips } from './agents'
import { MissingAgentNote, useMissingAgent } from './missingAgent'
import { botTemplates, type BotTemplate } from './botTemplates'
import { notHereText } from './farFolder'
import { dateLocale, t } from './i18n'
import { createListeners } from './listeners'
import { revealLabel } from './terminalSearch'

/** How often what the rows say of waking is read again besides when the bots change: the agents' usage moves on its own. */
const WAKES_LOOK_MS = 60_000

/** What each bot's row says of its waking by itself (see main/botWakes.ts), by bot id. */
// Read once for the whole window (the sidebar's rows and Your turn), while anything shows them.
let wakesNow: Record<string, BotWakeInfo> = {}
const wakesListeners = createListeners()
let wakesUsers = 0
let wakesStop: (() => void) | null = null
function subscribeWakes(listener: () => void): () => void {
  const unsubscribe = wakesListeners.subscribe(listener)
  if (wakesUsers++ === 0) {
    let asked = 0
    const read = () => {
      const n = ++asked
      void window.oyakata.botWakes().then(
        (info) => {
          if (n !== asked) return
          wakesNow = info
          wakesListeners.tell()
        },
        () => {},
      )
    }
    read()
    const stop = window.oyakata.onBotsChanged(read)
    const timer = setInterval(read, WAKES_LOOK_MS)
    wakesStop = () => {
      asked = -1
      stop()
      clearInterval(timer)
    }
  }
  return () => {
    unsubscribe()
    if (--wakesUsers === 0) {
      wakesStop?.()
      wakesStop = null
    }
  }
}

/** A bot its failed wakes paused, as Your turn shows it until it is resumed or kept paused there. */
export interface BotPausedByFailures {
  bot: Bot
  at: number
  failed: string
  /** Not paused: it stopped looking around (its looks failed over and over); the rest of its wakes go on. */
  look?: true
  /** Its agent's usage limit stopped the same work twice. */
  limit?: true
}

/** The bots paused as their wakes failed, or stopped looking around as their looks did, not yet dealt with in Your turn, the first stopped first. */
export function botsPausedByFailures(bots: readonly Bot[], wakes: Record<string, BotWakeInfo>): BotPausedByFailures[] {
  return bots.flatMap((bot): BotPausedByFailures[] => {
    const w = wakes[bot.id]
    const paused = bot.paused && w?.failed && w.failedAt !== undefined && !w.failedSeen ? [{ bot, at: w.failedAt, failed: w.failed, ...(w.failedAtLimit ? { limit: true as const } : {}) }] : []
    const looked = !bot.lookAround && w?.lookFailed && w.lookFailedAt !== undefined && !w.lookFailedSeen ? [{ bot, at: w.lookFailedAt, failed: w.lookFailed, look: true as const }] : []
    return [...paused, ...looked]
  }).sort((a, b) => a.at - b.at)
}

export function useBotWakes(): Record<string, BotWakeInfo> {
  return useSyncExternalStore(subscribeWakes, () => wakesNow)
}

/** Why a bot does not wake by itself, in a few words for its row. */
export function botStopText(stop: BotStop): string {
  if (stop.kind === 'paused') return t('Paused')
  if (stop.kind === 'limit') return t('Used its wakes for today')
  const at = stop.until === null ? '' : new Date(stop.until).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
  return at ? t('Usage {percent}%: back at {time}', { percent: stop.percent, time: at }) : t('Usage {percent}%', { percent: stop.percent })
}

/** The bots made, as the main process keeps them: read again each time they change. */
export function useBots(): Bot[] {
  const [bots, setBots] = useState<Bot[]>([])
  useEffect(() => {
    let asked = 0
    const read = () => {
      const n = ++asked
      void window.oyakata.bots().then(
        (list) => { if (n === asked) setBots(list) },
        () => {},
      )
    }
    read()
    const stop = window.oyakata.onBotsChanged(read)
    return () => {
      asked = -1
      stop()
    }
  }, [])
  return bots
}

/** A bot's face: the first letter of its name on its colour. */
export function BotFace({ bot }: { bot: Pick<Bot, 'name' | 'color'> }) {
  const initial = [...bot.name.trim()][0]?.toLocaleUpperCase() ?? '?'
  return <span className="bot-face" data-color={bot.color} aria-hidden="true">{initial}</span>
}

/**
 * How the bot's conversations start, picked as under a chat: its agent, then the model (and effort)
 * and the permission mode, from the same menus as the chips there.
 */
function BotStartPicks(props: { vendor: VendorId; vendorFixed?: boolean; onVendor: (vendor: VendorId) => void; command: string; launch: LaunchOptions; onLaunch: (launch: LaunchOptions) => void }) {
  const { vendor, launch } = props
  // The chips set a session's options; this one is only for them, never started.
  const draft: Session = { id: 'bot-draft', vendor, cwd: '', title: '', createdAt: 0, draft: true, ...(Object.keys(launch).length ? { launch } : {}) }
  const withOptions = hasLaunchOptions(vendor)
  return (
    <div className="bot-picks" role="group" aria-label={t('Agent')}>
      <span className="field-name">{t('Agent')}</span>
      {withOptions && <span className="field-name">{t('Model')}</span>}
      {withOptions && offeredPermissions(vendor, launch.permission).length > 0 && <span className="field-name">{t('Permissions')}</span>}
      <ChipMenu className="agent-chip" label={vendorById(vendor).label} title={props.vendorFixed ? t('A bot keeps the agent it was made with') : t('Agent')} disabled={props.vendorFixed}>
        {(close) => (
          <MenuList>
            {BOT_VENDORS.map((v, i) => (
              <MenuItem key={v} label={vendorById(v).label} digit={i + 1} checked={v === vendor}
                onPick={() => { if (v !== vendor) props.onVendor(v); close() }} />
            ))}
          </MenuList>
        )}
      </ChipMenu>
      {withOptions && <SessionOptionsChips session={draft} status="not-started" startsAsChat command={props.command} onApply={(next) => props.onLaunch(next)} />}
    </div>
  )
}

/** A file in a bot's folder, written with the folder's own separator. */
function inFolder(folder: string, file: string): string {
  return `${folder}${folder.includes('\\') ? '\\' : '/'}${file}`
}

/** The words the main process gives for a bot it could not make, said in the page's language. */
const REFUSALS = new Set(['Give the bot a name.', 'Another bot has this name.', 'This agent cannot be a bot yet.'])

/**
 * Makes a bot, or changes one (`bot`): its name, its role, the folders it works in, its agent and
 * how that starts. Its agent is chosen once, as its conversations are that agent's. The rest (its
 * limits, from the stage where it wakes by itself) keeps the usual values.
 */
/**
 * A limit typed in the settings, when it is a number other than the one the settings opened with:
 * nothing otherwise, so saving leaves alone what changed since (another window, or the bot paused
 * by itself after failing to wake).
 */
function changedLimit(key: 'wakesPerDay' | 'usagePercent', typed: string, opened: number | undefined): Partial<Record<typeof key, number>> {
  const n = Number(typed)
  if (typed.trim() === '' || !Number.isFinite(n) || Math.round(n) === opened) return {}
  return { [key]: Math.round(n) }
}

/**
 * Looking around as set in the settings, when it differs from what they opened with: null to stop
 * it, 'no hours' when none was given or one is not an hour from 0 to 23, nothing when unchanged.
 */
function changedLookAround(on: boolean, hours: string, weekdaysOnly: boolean, focus: string, opened: BotLookAround | undefined): BotLookAround | null | 'no hours' | undefined {
  if (!on) return opened ? null : undefined
  const list = [...new Set(hours.split(/[\s,、]+/).filter(Boolean).map(Number))].sort((a, b) => a - b)
  if (list.length === 0 || list.some((h) => !Number.isInteger(h) || h < 0 || h > 23)) return 'no hours'
  const look = { hours: list, weekdaysOnly, focus: focus.trim() }
  return opened && JSON.stringify(look) === JSON.stringify({ hours: opened.hours, weekdaysOnly: opened.weekdaysOnly, focus: opened.focus }) ? undefined : look
}

export function BotDialog(props: { bot?: Bot; vendor: VendorId; commandFor: (vendor: VendorId) => string; onClose: () => void; onSaved: (bot: Bot) => void; onSchedule: (bot: Bot) => void }) {
  const editing = props.bot
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(editing?.name ?? '')
  const [role, setRole] = useState(editing?.role ?? '')
  // The template picked, when making one: only what it wrote is replaced by picking another.
  const [template, setTemplate] = useState<BotTemplate>()
  const [projects, setProjects] = useState<string[]>(editing?.projects ?? [])
  const [vendor, setVendor] = useState<VendorId>(editing?.vendor ?? (BOT_VENDORS.includes(props.vendor) ? props.vendor : BOT_VENDORS[0]!))
  const [launch, setLaunch] = useState<LaunchOptions>(editing?.launch ?? {})
  // How much it may wake by itself (kept as whole numbers; the main process keeps them within bounds).
  const [wakesPerDay, setWakesPerDay] = useState(String(editing?.limits.wakesPerDay ?? ''))
  const [usagePercent, setUsagePercent] = useState(String(editing?.limits.usagePercent ?? ''))
  const [paused, setPaused] = useState(!!editing?.paused)
  // Looking around: off until the person gives it hours.
  const [looks, setLooks] = useState(!!editing?.lookAround)
  // What it looked at before its looks failed and it stopped: still there to turn on again.
  const wakeInfo = useBotWakes()
  const was = editing?.lookAround ?? (editing ? wakeInfo[editing.id]?.lookWas : undefined)
  const [lookHours, setLookHours] = useState(was?.hours.join(', ') ?? '9')
  const [lookWeekdays, setLookWeekdays] = useState(was?.weekdaysOnly ?? true)
  const [lookFocus, setLookFocus] = useState(was?.focus ?? editing?.lookFocus ?? '')
  const [error, setError] = useState('')
  const agent = useMissingAgent(editing ? undefined : vendor, props.commandFor(vendor))
  const [making, setMaking] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])

  const startFrom = (next: BotTemplate | undefined) => {
    setName((now) => (!now.trim() || now === template?.name ? next?.name ?? '' : now))
    setRole((now) => (!now.trim() || now === template?.role ? next?.role ?? '' : now))
    setTemplate(next)
    setError('')
  }
  const addFolder = async () => {
    const folder = await window.oyakata.pickFolder()
    if (!folder) return
    const why = notHereText(folder)
    setError(why ?? '')
    if (!why) setProjects((list) => (list.includes(folder) ? list : [...list, folder].slice(0, BOT_PROJECTS_MAX)))
  }
  // Something here that Save has not kept: leaving for another page would drop it.
  const unsaved = !!editing && (name !== editing.name || role !== editing.role || paused !== !!editing.paused
    || JSON.stringify(projects) !== JSON.stringify(editing.projects) || JSON.stringify(launch) !== JSON.stringify(editing.launch ?? {})
    || wakesPerDay !== String(editing.limits.wakesPerDay ?? '') || usagePercent !== String(editing.limits.usagePercent ?? '')
    || changedLookAround(looks, lookHours, lookWeekdays, lookFocus, editing.lookAround) !== undefined)
  const create = async () => {
    if (making) return
    if (!name.trim()) return setError(t('Give the bot a name.'))
    setMaking(true)
    setError('')
    if (!editing && await agent.check()) return setMaking(false)
    // Only what was changed here: the main process puts changed limits onto the bot's current ones.
    const limits = editing ? { ...changedLimit('wakesPerDay', wakesPerDay, editing.limits.wakesPerDay), ...changedLimit('usagePercent', usagePercent, editing.limits.usagePercent) } : {}
    const look = editing ? changedLookAround(looks, lookHours, lookWeekdays, lookFocus, editing.lookAround) : undefined
    if (look === 'no hours') {
      setMaking(false)
      return setError(t('Give the hours it looks around, from 0 to 23.'))
    }
    const change = { name, role, projects, launch, ...(Object.keys(limits).length ? { limits } : {}), ...(editing && paused !== !!editing.paused ? { paused } : {}), ...(look !== undefined ? { lookAround: look } : {}) }
    const made = await (editing ? window.oyakata.updateBot(editing.id, change) : window.oyakata.createBot({ name, role, projects, vendor, launch, ...(template?.focus ? { lookFocus: template.focus } : {}) }))
      .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
    if (made.ok) return props.onSaved(made.bot)
    setMaking(false)
    setError(REFUSALS.has(made.error) ? t(made.error) : made.error)
  }

  return (
    <dialog ref={dialog} className="modal create-bot" aria-labelledby="create-bot-title" onCancel={(e) => { e.preventDefault(); if (!making) props.onClose() }}>
      <header className="modal-head"><h1 id="create-bot-title">{editing ? t('Settings of {name}', { name: editing.name }) : t('Create a bot')}</h1></header>
      <p className="hint">{editing ? t('Its name changes at once; its role and how it starts, from its next conversation.') : t('A bot keeps its role and what it learns from one conversation to the next.')}</p>
      {!editing && (
        <div className="create-bot-template" role="group" aria-label={t('Start from')}>
          <span className="field-name">{t('Start from')}</span>
          <ChipMenu className="template-chip" label={template?.name ?? t('No template')} title={t('Start from')}>
            {(close) => (
              <MenuList>
                {[undefined, ...botTemplates()].map((choice, i) => (
                  <MenuItem key={choice?.id ?? 'none'} label={choice?.name ?? t('No template')} digit={i + 1} checked={choice?.id === template?.id}
                    onPick={() => { startFrom(choice); close() }} />
                ))}
              </MenuList>
            )}
          </ChipMenu>
        </div>
      )}
      <label>
        {t('Name')}
        <input autoFocus value={name} maxLength={BOT_NAME_MAX} placeholder={t('News desk')} onChange={(e) => { setName(e.target.value); setError('') }} />
      </label>
      <label>
        {t('Role')}
        <textarea rows={4} value={role} maxLength={BOT_ROLE_MAX} placeholder={t('Follow the sessions I start for the frontend and tell me which are stuck or waiting for me.')} onChange={(e) => setRole(e.target.value)} />
      </label>
      <div className="create-bot-folders" role="group" aria-label={t('Folders it works in')}>
        <span className="field-name">{t('Folders it works in')}</span>
        {projects.map((p) => (
          <span key={p} className="create-bot-folder" title={p}>
            {folderName(p)}
            <button type="button" aria-label={t('Remove {folder}', { folder: folderName(p) })} onClick={() => setProjects((list) => list.filter((x) => x !== p))}>×</button>
          </span>
        ))}
        {projects.length < BOT_PROJECTS_MAX && <button type="button" className="mini" onClick={() => void addFolder()}>{t('Add folder…')}</button>}
      </div>
      <BotStartPicks vendor={vendor} vendorFixed={!!editing} onVendor={(v) => { setVendor(v); setLaunch({}) }} command={props.commandFor(vendor)} launch={launch} onLaunch={setLaunch} />
      {editing && (
        <fieldset className="create-bot-limits">
          <legend>{t('Waking by itself')}</legend>
          <label>
            {t('Times a day, at most')}
            <input type="number" min={0} max={500} step={1} value={wakesPerDay} onChange={(e) => setWakesPerDay(e.target.value)} />
          </label>
          <label>
            {t('Stops waking at this much of its plan (%)')}
            <input type="number" min={1} max={100} step={1} value={usagePercent} onChange={(e) => setUsagePercent(e.target.value)} />
          </label>
          <label className="create-bot-paused">
            <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
            {t('Paused')}
          </label>
          {/* The times it is woken at are tasks of their own. */}
          <button type="button" className="mini" disabled={making || unsaved} title={unsaved ? t('Save your changes first.') : undefined} onClick={() => props.onSchedule(editing)}>{t('New task')}</button>
        </fieldset>
      )}
      {editing && editing.vendor === 'claude' && (
        <fieldset className="create-bot-limits create-bot-look">
          <legend>{t('Looking around')}</legend>
          <label className="create-bot-paused create-bot-look-on">
            <input type="checkbox" checked={looks} onChange={(e) => { setLooks(e.target.checked); setError('') }} />
            {t('Look for work nobody asked for, and suggest it')}
          </label>
          {looks && (
            <>
              <label>
                {t('At these hours')}
                <input value={lookHours} placeholder="9, 17" onChange={(e) => { setLookHours(e.target.value); setError('') }} />
              </label>
              <label className="create-bot-paused">
                <input type="checkbox" checked={lookWeekdays} onChange={(e) => setLookWeekdays(e.target.checked)} />
                {t('Weekdays only')}
              </label>
              <label className="create-bot-look-focus">
                {t('What to look at')}
                <textarea rows={2} value={lookFocus} maxLength={1000} placeholder={t('Open issues, failing checks, docs that are out of date.')} onChange={(e) => setLookFocus(e.target.value)} />
              </label>
              <p className="hint">{t('It only reads, in its folders, and counts as a wake. What it suggests waits in Items until you take it up.')}</p>
            </>
          )}
        </fieldset>
      )}
      {editing && (
        <p className="create-bot-files">
          <button type="button" className="link-button" onClick={() => void window.oyakata.openFile(inFolder(editing.folder, 'MEMORY.md'), undefined, 'open')}>{t('Open its memory')}</button>
          <button type="button" className="link-button" title={editing.folder} onClick={() => void window.oyakata.openFile(inFolder(editing.folder, 'AGENTS.md'), undefined, 'reveal')}>{revealLabel()}</button>
        </p>
      )}
      {editing && <MemoryHistory key={editing.id} id={editing.id} />}
      {agent.missing && <MissingAgentNote vendor={vendor} onCheck={() => void agent.check(true)} />}
      {error && <p role="alert" className="create-bot-error">{error}</p>}
      <footer>
        <button className="mini" disabled={making} onClick={props.onClose}>{t('Cancel')}</button>
        <button className="primary" disabled={making || agent.missing} onClick={() => void create()}>{editing ? t(making ? 'Saving…' : 'Save') : t(making ? 'Creating…' : 'Create')}</button>
      </footer>
    </dialog>
  )
}

/** History stays in the bot's settings. Restoring is independent of saving its role or limits. */
function MemoryHistory({ id }: { id: string }) {
  const [history, setHistory] = useState<BotMemoryHistory | null>()
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const version = history?.versions[index]
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let live = true
    void window.oyakata.hasBotMemoryHistory(id).then((has) => { if (live) setAvailable(has) }).catch(() => {})
    return () => { live = false }
  }, [id])
  const load = async (restore = false) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    if (restore && version && history) {
      const ok = await window.oyakata.restoreBotMemory(id, version.at, version.text, history.current).catch(() => false)
      setNotice(ok ? t('Memory restored. The previous version is now first in the list.') : t('Could not restore this version. Check the latest memory and try again.'))
    }
    setHistory(await window.oyakata.botMemoryHistory(id).catch(() => null))
    setIndex(0)
    setBusy(false)
  }

  if (!available) return null
  return (
    <details className="bot-memory" onToggle={(e) => { if (e.currentTarget.open) void load() }}>
      <summary>{t('Memory history')}</summary>
      {history === undefined ? <p className="hint">{t('Loading…')}</p>
        : history === null ? <p role="alert" className="create-bot-error">{t('Could not read the memory or its history.')}</p>
        : !version ? <p className="hint">{t('No saved versions yet.')}</p>
        : <>
          <label>
            {t('Saved on')}
            <select disabled={busy} value={index} onChange={(e) => { setIndex(Number(e.target.value)); setNotice('') }}>
              {history.versions.map((v, i) => (
                <option key={v.at} value={i}>{new Date(v.at).toLocaleString(dateLocale())}</option>
              ))}
            </select>
          </label>
          <pre tabIndex={0} key={version.at}>{version.text || t('Empty memory')}</pre>
          <p className="hint">{t('Restoring replaces MEMORY.md now and saves the current version here. Topic files stay as they are.')}</p>
          <button type="button" className="mini" disabled={busy || version.text === history.current} onClick={() => void load(true)}>
            {t('Restore this version')}
          </button>
        </>}
      <div role="status">{notice}</div>
    </details>
  )
}
