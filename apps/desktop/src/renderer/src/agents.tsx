// Vendor launch options in the UI: the model, effort and permission fields of
// the new session form and of each pane's options chip, and the signed-in
// note.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  canResume,
  effortChoices,
  hasLaunchOptions,
  isValidOptionValue,
  permissionChoice,
  permissionChoices,
  sameLaunchOptions,
  vendorById,
  type LaunchOptions,
  type Session,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import type { AgentCheck } from '../../shared/api'
import { t } from './i18n'

/** Checks a vendor CLI once per command; `recheck` asks again. */
export function useAgentCheck(vendor: VendorId, command: string): { check: AgentCheck | null; recheck: () => void } {
  const [check, setCheck] = useState<AgentCheck | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!hasLaunchOptions(vendor)) {
      setCheck(null)
      return
    }
    let live = true
    setCheck(null)
    void window.oyakata.checkAgent(vendor, command, round > 0).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
  }, [vendor, command, round])
  return { check, recheck: useCallback(() => setRound((r) => r + 1), []) }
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
  const model = models.find((m) => m.id === value.model)
  const efforts = effortChoices(vendor, model)
  const permissions = permissionChoices(vendor)
  return (
    <div className="launch-options">
      <label>
        {t('Model')}
        <input
          list={listId}
          value={value.model ?? ''}
          placeholder={t('Default')}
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
          <option value="">{model?.defaultEffort ? t('Default ({effort})', { effort: model.defaultEffort }) : t('Default')}</option>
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
            <option value="">{t('Default (as configured for {agent})', { agent: vendorById(vendor).label })}</option>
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
 * The chips at the bottom right of a pane, as in the Claude desktop app's Code
 * tab: one for the model and effort, one for the permission mode. Each opens a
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
  return (
    <>
      <ChipMenu
        className="model-chip"
        label={[launch.model ?? t('Default model'), launch.effort].filter(Boolean).join(' · ')}
        title={t('Model and effort')}
      >
        {(close) => <ModelMenu session={session} command={props.command} running={running} apply={apply} close={close} />}
      </ChipMenu>
      {permissions.length > 0 && (
        <ChipMenu
          className="permission-chip"
          label={permission ? t(permission.label) : t('Default permissions')}
          title={t('Permission mode')}
        >
          {(close) => (
            <MenuList>
              <MenuItem
                checked={!permission}
                label={t('Default')}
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

/** A chip that opens a menu above itself, aligned to its right edge. Escape or a click outside closes it. */
function ChipMenu(props: { className: string; label: string; title: string; children: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setAt(null), [])
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey)
    // Capture phase: the chips stop mousedown from reaching the pane, which would also hide it from here.
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at, close])
  return (
    <div className="chip-wrap" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <button
        className={`options-chip ${props.className}`}
        title={props.title}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return close()
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 4 })
        }}
      >
        {props.label}
      </button>
      {at && (
        <div className="options-menu" role="menu" aria-label={props.title} style={{ right: at.right, bottom: at.bottom }}>
          {props.children(close)}
        </div>
      )}
    </div>
  )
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

/** Models as a list (number keys pick them), then Effort and Other model as submenus that open to the left. */
function ModelMenu(props: {
  session: Session
  command: string
  running: boolean
  apply: (next: LaunchOptions) => boolean
  close: () => void
}) {
  const { session, apply, close } = props
  const launch = session.launch ?? {}
  const { check } = useAgentCheck(session.vendor, props.command)
  const [sub, setSub] = useState<'effort' | 'other' | null>(null)
  const [custom, setCustom] = useState('')
  const models = check?.models ?? []
  const current = models.find((m) => m.id === launch.model)
  const efforts = effortChoices(session.vendor, current)
  const pickModel = (model: string | undefined) => {
    // Another model may not take the same effort levels; keep the effort only when it does.
    const next = models.find((m) => m.id === model)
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
        label={t('Default')}
        detail={t('As configured for {agent}', { agent: vendorById(session.vendor).label })}
        checked={!launch.model}
        onPick={() => pickModel(undefined)}
        onHover={() => setSub(null)}
      />
      {!check && <p className="menu-note">{t('Loading models…')}</p>}
      {models.map((m, i) => (
        <MenuItem
          key={m.id}
          label={t(m.label)}
          checked={launch.model === m.id}
          hint={i < 9 ? String(i + 1) : undefined}
          onPick={() => pickModel(m.id)}
          onHover={() => setSub(null)}
        />
      ))}
      {launch.model && !current && check && (
        <MenuItem label={launch.model} checked onPick={close} onHover={() => setSub(null)} />
      )}
      <hr />
      <div className="submenu-anchor">
        <MenuItem
          label={t('Effort')}
          hint={launch.effort ?? (current?.defaultEffort ? t('Default ({effort})', { effort: current.defaultEffort }) : t('Default'))}
          arrow
          onPick={() => setSub(sub === 'effort' ? null : 'effort')}
          onHover={() => setSub('effort')}
        />
        {sub === 'effort' && (
          <div className="options-menu submenu" role="menu" aria-label={t('Effort')}>
            <MenuList>
              <MenuItem
                label={t('Default')}
                detail={current?.defaultEffort ? t('{effort} for this model', { effort: current.defaultEffort }) : undefined}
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
