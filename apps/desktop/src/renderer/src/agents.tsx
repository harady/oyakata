// Vendor launch options in the UI: the model, effort and permission fields of
// the new session form and of each pane's options chip, and the signed-in
// note.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  canResume,
  defaultEffort,
  effortChoices,
  findModel,
  hasLaunchOptions,
  isValidOptionValue,
  permissionChoice,
  permissionChoices,
  sameLaunchOptions,
  vendorById,
  type AgentDefaults,
  type LaunchOptions,
  type ModelChoice,
  type Session,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import type { AgentCheck } from '../../shared/api'
import { t } from './i18n'

/**
 * Checks a vendor CLI once per command; `recheck` asks again. `reread` only
 * reads the model lists and default settings again (cheap; no command runs),
 * keeping the current result on screen meanwhile. `cwd` adds that folder's own settings.
 */
export function useAgentCheck(
  vendor: VendorId,
  command: string,
  cwd?: string,
): { check: AgentCheck | null; recheck: () => void; reread: () => void } {
  const [check, setCheck] = useState<AgentCheck | null>(null)
  const [round, setRound] = useState(0)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (!hasLaunchOptions(vendor)) {
      setCheck(null)
      return
    }
    let live = true
    setCheck(null)
    void window.oyakata.checkAgent(vendor, command, round > 0, cwd).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
  }, [vendor, command, cwd, round])
  useEffect(() => {
    if (!reads || !hasLaunchOptions(vendor)) return
    let live = true
    void window.oyakata.checkAgent(vendor, command, false, cwd).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
    // Only a new request reads again; the effect above covers the rest.
  }, [reads])
  return { check, recheck: useCallback(() => setRound((r) => r + 1), []), reread: useCallback(() => setReads((r) => r + 1), []) }
}

/** A model ID or alias by the vendor's own name for it ("opus" → "Opus 5.5"), or as it is when unknown. */
function modelName(models: readonly ModelChoice[], id: string): string {
  return t(findModel(models, id)?.label ?? id)
}

/** The name of a permission mode the agent's own settings start it in, when they name one. */
function defaultPermissionName(vendor: VendorId, defaults: AgentDefaults | undefined): string | undefined {
  const id = defaults?.permission
  if (!id) return undefined
  const choice = permissionChoices(vendor).find((p) => p.id === id)
  return choice ? t(choice.label) : id
}

/** One line on whether the agent can start: found, signed in. Words and a symbol, not color alone. */
export function SignInNote(props: { vendor: VendorId; command: string; check: AgentCheck | null }) {
  const { vendor, command, check } = props
  if (!hasLaunchOptions(vendor)) return null
  const label = vendorById(vendor).label
  if (!check) return <p className="agent-note">… {t('Checking {agent}', { agent: label })}</p>
  if (check.installed === false) {
    // The command is set in <code> inside the sentence, so the translated sentence is split at it.
    const [before, after] = t('{command} was not found. Install {agent}, or set its command in Settings.', { command: '{command}', agent: label }).split('{command}')
    return (
      <p className="agent-note bad">
        ✕ {before}
        <code>{command}</code>
        {after}
      </p>
    )
  }
  if (check.signIn === 'signed-in') return <p className="agent-note ok">✓ {t('Signed in')}</p>
  if (check.signIn === 'signed-out') {
    return <p className="agent-note bad">! {t('Not signed in. {agent} will ask you to sign in when it starts.', { agent: label })}</p>
  }
  return <p className="agent-note">? {check.detail ? t('Sign-in could not be checked: {detail}', { detail: t(check.detail) }) : t('Sign-in could not be checked')}</p>
}

/** Model and effort for a new session. "Default" passes nothing to the vendor. */
export function LaunchOptionFields(props: {
  vendor: VendorId
  check: AgentCheck | null
  value: LaunchOptions
  onChange: (value: LaunchOptions) => void
}) {
  const listId = useId()
  const { vendor, check, value } = props
  if (!hasLaunchOptions(vendor)) return null
  const models = check?.models ?? []
  const defaults = check?.defaults
  const model = findModel(models, value.model || defaults?.model)
  const efforts = effortChoices(vendor, model)
  const effortDefault = defaultEffort(model, defaults)
  const permissions = permissionChoices(vendor)
  const permissionDefault = defaultPermissionName(vendor, defaults)
  return (
    <div className="launch-options">
      <label>
        {t('Model')}
        <input
          list={listId}
          value={value.model ?? ''}
          placeholder={defaults?.model ? t('Default ({model})', { model: modelName(models, defaults.model) }) : t('Default')}
          spellCheck={false}
          onChange={(e) => props.onChange({ ...value, model: e.target.value })}
        />
        <datalist id={listId}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {t(m.label)}
            </option>
          ))}
        </datalist>
      </label>
      <label>
        {t('Effort')}
        <select value={value.effort ?? ''} onChange={(e) => props.onChange({ ...value, effort: e.target.value })}>
          <option value="">{effortDefault ? t('Default ({effort})', { effort: effortDefault.effort }) : t('Default')}</option>
          {efforts.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
          {value.effort && !efforts.includes(value.effort) && <option value={value.effort}>{value.effort}</option>}
        </select>
      </label>
      {permissions.length > 0 && (
        <label className="wide">
          {t('Permissions')}
          <select
            value={value.permission ?? ''}
            onChange={(e) => props.onChange({ ...value, permission: e.target.value })}
          >
            <option value="">
              {permissionDefault ? t('Default ({mode})', { mode: permissionDefault }) : t('Default (as configured for {agent})', { agent: vendorById(vendor).label })}
            </option>
            {permissions.map((p) => (
              <option key={p.id} value={p.id} title={t(p.detail)}>
                {t(p.label)} — {t(p.detail)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

/** Statuses in which the agent process is running, so a change needs a restart. */
const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'quiet']
/** Statuses in which a restart would cut the agent off in the middle of something. */
const BUSY: readonly SessionStatus[] = ['working', 'needs-approval']

type ApplyOptions = (launch: LaunchOptions, restart: boolean) => void

/**
 * The chips at the bottom right of a pane: one for the model and effort, one for the permission mode. Each opens a
 * list; picking an item applies it at once. The agent is restarted with its
 * conversation resumed, because vendor CLIs take these only when they start.
 */
export function SessionOptionsChips(props: {
  session: Session
  status: SessionStatus
  command: string
  onApply: ApplyOptions
}) {
  const { session, status } = props
  const launch = session.launch ?? {}
  const running = RUNNING.includes(status)
  const apply = (next: LaunchOptions) => {
    if (sameLaunchOptions(next, session.launch)) return true
    if (running && BUSY.includes(status) && !confirm(t('The agent is in the middle of a turn. Restart it now with this change? The turn will stop.'))) {
      return false
    }
    props.onApply(next, running)
    return true
  }
  const permissions = permissionChoices(session.vendor)
  const permission = permissionChoice(session.vendor, launch)
  // The chips name what the agent actually starts with, its own defaults included, as Claude Code's chips do.
  const { check, reread } = useAgentCheck(session.vendor, props.command, session.cwd)
  const models = check?.models ?? []
  const defaults = check?.defaults
  const modelId = launch.model ?? defaults?.model
  const effort = launch.effort ?? defaultEffort(findModel(models, modelId), defaults)?.effort
  const permissionDefault = defaultPermissionName(session.vendor, defaults)
  // A shortcut asks for one of the menus (see OPEN_CHIP_EVENT).
  const [request, setRequest] = useState<{ which: string; n: number }>({ which: '', n: 0 })
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ sessionId: string; which: string }>).detail
      if (detail?.sessionId === session.id) setRequest((r) => ({ which: detail.which, n: r.n + 1 }))
    }
    window.addEventListener(OPEN_CHIP_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_CHIP_EVENT, onOpen)
  }, [session.id])
  const modelRequest = request.which === 'model' || request.which === 'effort' ? request.n : 0
  return (
    <>
      <ChipMenu
        className="model-chip"
        label={[modelId ? modelName(models, modelId) : t('Default model'), effort].filter(Boolean).join(' · ')}
        title={t('Model and effort')}
        onOpen={reread}
        openRequest={modelRequest}
      >
        {(close, byKeys) => (
          <ModelMenu session={session} check={check} running={running} apply={apply} close={close} startWithEffort={byKeys && request.which === 'effort'} />
        )}
      </ChipMenu>
      {permissions.length > 0 && (
        <ChipMenu
          className="permission-chip"
          label={permission ? t(permission.label) : (permissionDefault ?? t('Default permissions'))}
          title={t('Permission mode')}
          onOpen={reread}
          openRequest={request.which === 'permission' ? request.n : 0}
        >
          {(close) => (
            <MenuList>
              <MenuItem
                checked={!permission}
                label={permissionDefault ? t('Default ({mode})', { mode: permissionDefault }) : t('Default')}
                detail={t('As configured for {agent}', { agent: vendorById(session.vendor).label })}
                onPick={() => apply({ ...launch, permission: undefined }) && close()}
              />
              {permissions.map((p) => (
                <MenuItem
                  key={p.id}
                  checked={permission?.id === p.id}
                  label={t(p.label)}
                  detail={t(p.detail)}
                  onPick={() => apply({ ...launch, permission: p.id }) && close()}
                />
              ))}
              <RestartNote session={session} running={running} />
            </MenuList>
          )}
        </ChipMenu>
      )}
    </>
  )
}

/**
 * Asks a session's chips to open a menu, as their shortcuts do (Ctrl+Shift+I, E and M):
 * a window event with `{ sessionId, which }`, where which is model, effort or permission.
 */
export const OPEN_CHIP_EVENT = 'oyakata:open-chip'

/** A chip that opens a menu above itself, aligned to its right edge. Escape or a click outside closes it. */
export function ChipMenu(props: {
  className: string
  label: string
  title: string
  onOpen?: () => void
  /** Opens the menu each time it changes (a shortcut asked for it); 0 does nothing. */
  openRequest?: number
  /** `byKeys`: this time the menu was opened by its shortcut. */
  children: (close: () => void, byKeys: boolean) => ReactNode
}) {
  const [at, setAt] = useState<{ right: number; bottom: number; byKeys: boolean } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // Where the keyboard was before a shortcut opened the menu, to give it back on closing.
  const back = useRef<HTMLElement | null>(null)
  const close = useCallback(() => {
    setAt(null)
    const el = back.current
    back.current = null
    if (el?.isConnected) setTimeout(() => el.focus(), 0)
  }, [])
  const open = (byKeys: boolean) => {
    const r = button.current?.getBoundingClientRect()
    if (!r) return
    back.current = byKeys && document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAt({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 4, byKeys })
    // The agent's settings may have changed since; read them again.
    props.onOpen?.()
  }
  useEffect(() => {
    if (props.openRequest) open(true)
    // Only a new request opens it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.openRequest])
  // Opened by keys: the keyboard moves into the menu, onto the current choice.
  useEffect(() => {
    if (!at?.byKeys) return
    const list = menu.current?.querySelector('.submenu') ?? menu.current
    const item = list?.querySelector<HTMLElement>('.menu-item[aria-checked="true"]') ?? list?.querySelector<HTMLElement>('.menu-item')
    item?.focus()
  }, [at])
  useEffect(() => {
    if (!at) return
    // Capture phase, and kept from going further: Esc must close the menu, not reach a terminal and stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey, true)
    // Capture phase: the chips stop mousedown from reaching the pane, which would also hide it from here.
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at, close])
  return (
    <div className="chip-wrap" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <button
        ref={button}
        className={`options-chip ${props.className}`}
        title={props.title}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? close() : open(false))}
      >
        {props.label}
      </button>
      {at && (
        <div
          className="options-menu"
          role="menu"
          aria-label={props.title}
          style={{ right: at.right, bottom: at.bottom }}
          ref={menu}
          onKeyDown={(e) => moveInMenu(e.nativeEvent)}
        >
          {props.children(close, at.byKeys)}
        </div>
      )}
    </div>
  )
}

/** Up and down arrows move between the items of the menu (or submenu) that has the keyboard. */
export function moveInMenu(e: KeyboardEvent): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const list = current?.closest('[role="menu"]')
  if (!list) return
  const items = [...list.querySelectorAll<HTMLElement>('.menu-item')].filter((i) => i.closest('[role="menu"]') === list)
  if (!items.length) return
  e.preventDefault()
  const i = items.indexOf(current!)
  const down = e.key === 'ArrowDown'
  items[i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : items.length - 1)) % items.length]?.focus()
}

export function MenuList(props: { children: ReactNode }) {
  return <div className="menu-list">{props.children}</div>
}

export function MenuItem(props: {
  label: string
  detail?: string
  checked?: boolean
  hint?: string
  arrow?: boolean
  onPick: () => void
  onHover?: () => void
}) {
  return (
    <button
      className="menu-item"
      role={props.arrow ? 'menuitem' : 'menuitemradio'}
      aria-checked={props.arrow ? undefined : Boolean(props.checked)}
      onClick={props.onPick}
      onMouseEnter={props.onHover}
    >
      <span className="mi-text">
        <span className="mi-label">{props.label}</span>
        {props.detail && <span className="mi-detail">{props.detail}</span>}
      </span>
      {props.hint && <span className="mi-hint">{props.hint}</span>}
      {props.checked && (
        <span className="mi-check" aria-hidden="true">
          ✓
        </span>
      )}
      {props.arrow && (
        <span className="mi-arrow" aria-hidden="true">
          ›
        </span>
      )}
    </button>
  )
}

function RestartNote(props: { session: Session; running: boolean }) {
  // On the New session page nothing runs yet, and the choice is plainly what it starts with.
  if (props.session.draft) return null
  const resumes = Boolean(props.session.vendorSessionId) && canResume(props.session.vendor)
  return (
    <p className="menu-note">
      {!props.running
        ? t('Used the next time this session starts.')
        : resumes
          ? t('A change restarts the agent and resumes this conversation.')
          : t('A change restarts the agent.')}
    </p>
  )
}

/**
 * Models as a list (number keys pick them), then Effort and Other model as
 * submenus that open to the left. "Default" and each alias say which model
 * they are now ("Default (Opus 5.5)", "Opus 5.5 · Latest Opus").
 */
function ModelMenu(props: {
  session: Session
  check: AgentCheck | null
  running: boolean
  apply: (next: LaunchOptions) => boolean
  close: () => void
  /** Opens with the effort list showing (its shortcut, Ctrl+Shift+E). */
  startWithEffort?: boolean
}) {
  const { session, check, apply, close } = props
  const launch = session.launch ?? {}
  const agent = vendorById(session.vendor).label
  const [sub, setSub] = useState<'effort' | 'other' | null>(props.startWithEffort ? 'effort' : null)
  const [custom, setCustom] = useState('')
  const all = check?.models ?? []
  const models = all.filter((m) => !m.more)
  const others = all.filter((m) => m.more)
  const defaults = check?.defaults
  // The model that runs: the chosen one, or the agent's default.
  const current = findModel(all, launch.model ?? defaults?.model)
  const efforts = effortChoices(session.vendor, current)
  const effortDefault = defaultEffort(current, defaults)
  // A chosen model that is not in the main list (one from Other model, or typed in) is shown there too.
  const chosenElsewhere = launch.model && check && !models.some((m) => m.id === launch.model) ? (all.find((m) => m.id === launch.model)?.label ?? launch.model) : null
  const pickModel = (model: string | undefined) => {
    // Another model may not take the same effort levels; keep the effort only when it does.
    const next = findModel(all, model ?? defaults?.model)
    const keepEffort = launch.effort && effortChoices(session.vendor, next).includes(launch.effort)
    if (apply({ ...launch, model, effort: keepEffort ? launch.effort : undefined })) close()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      const n = Number(e.key)
      if (n >= 1 && n <= Math.min(models.length, 9)) pickModel(models[n - 1]!.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <MenuList>
      <MenuItem
        label={defaults?.model ? t('Default ({model})', { model: modelName(all, defaults.model) }) : t('Default')}
        detail={t('As configured for {agent}', { agent })}
        checked={!launch.model}
        onPick={() => pickModel(undefined)}
        onHover={() => setSub(null)}
      />
      {!check && <p className="menu-note">{t('Loading models…')}</p>}
      {models.map((m, i) => (
        <MenuItem
          key={m.id}
          label={t(m.label)}
          detail={m.latest ? t('Latest {model}', { model: m.latest }) : undefined}
          checked={launch.model === m.id}
          hint={i < 9 ? String(i + 1) : undefined}
          onPick={() => pickModel(m.id)}
          onHover={() => setSub(null)}
        />
      ))}
      {chosenElsewhere && <MenuItem label={t(chosenElsewhere)} checked onPick={close} onHover={() => setSub(null)} />}
      <hr />
      <div className="submenu-anchor">
        <MenuItem
          label={t('Effort')}
          hint={launch.effort ?? (effortDefault ? t('Default ({effort})', { effort: effortDefault.effort }) : t('Default'))}
          arrow
          onPick={() => setSub(sub === 'effort' ? null : 'effort')}
          onHover={() => setSub('effort')}
        />
        {sub === 'effort' && (
          <div className="options-menu submenu" role="menu" aria-label={t('Effort')}>
            <MenuList>
              <MenuItem
                label={effortDefault ? t('Default ({effort})', { effort: effortDefault.effort }) : t('Default')}
                detail={
                  effortDefault?.from === 'settings'
                    ? t('As configured for {agent}', { agent })
                    : effortDefault && current
                      ? t('Default for {model}', { model: t(current.label) })
                      : undefined
                }
                checked={!launch.effort}
                onPick={() => apply({ ...launch, effort: undefined }) && close()}
              />
              {efforts.map((e) => (
                <MenuItem key={e} label={e} checked={launch.effort === e} onPick={() => apply({ ...launch, effort: e }) && close()} />
              ))}
            </MenuList>
          </div>
        )}
      </div>
      <div className="submenu-anchor">
        <MenuItem label={t('Other model')} arrow onPick={() => setSub(sub === 'other' ? null : 'other')} onHover={() => setSub('other')} />
        {sub === 'other' && (
          <div className="options-menu submenu" role="dialog" aria-label={t('Other model')}>
            {others.length > 0 && (
              <MenuList>
                {others.map((m) => (
                  <MenuItem key={m.id} label={t(m.label)} checked={launch.model === m.id} onPick={() => pickModel(m.id)} />
                ))}
                <hr />
              </MenuList>
            )}
            <form
              className="menu-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (isValidOptionValue(custom.trim())) pickModel(custom.trim())
              }}
            >
              <label>
                {t('Model ID')}
                <input autoFocus value={custom} spellCheck={false} placeholder={t('for example opus[1m]')} onChange={(e) => setCustom(e.target.value)} />
              </label>
              <button type="submit" className="primary" disabled={!isValidOptionValue(custom.trim())}>
                {t('Use this model')}
              </button>
            </form>
          </div>
        )}
      </div>
      <RestartNote session={session} running={props.running} />
    </MenuList>
  )
}
