// Vendor launch options in the UI: the model, effort and permission fields of
// the new session form and of each pane's options chip, the signed-in note,
// and the Agents group of the settings.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  canResume,
  effortChoices,
  hasLaunchOptions,
  launchOptionsLabel,
  permissionChoices,
  sameLaunchOptions,
  setVendorCommand,
  vendorById,
  vendorCommand,
  VENDORS,
  type AppSettings,
  type AppState,
  type LaunchOptions,
  type Session,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import type { AgentCheck } from '../../shared/api'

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
  if (!check) return <p className="agent-note">… Checking {label}</p>
  if (check.installed === false) {
    return (
      <p className="agent-note bad">
        ✕ <code>{command}</code> was not found. Install {label}, or set its command in Settings.
      </p>
    )
  }
  if (check.signIn === 'signed-in') return <p className="agent-note ok">✓ Signed in</p>
  if (check.signIn === 'signed-out') {
    return <p className="agent-note bad">! Not signed in. {label} will ask you to sign in when it starts.</p>
  }
  return <p className="agent-note">? Sign-in could not be checked{check.detail ? `: ${check.detail}` : ''}</p>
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
        Model
        <input
          list={listId}
          value={value.model ?? ''}
          placeholder="Default"
          spellCheck={false}
          onChange={(e) => props.onChange({ ...value, model: e.target.value })}
        />
        <datalist id={listId}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </datalist>
      </label>
      <label>
        Effort
        <select value={value.effort ?? ''} onChange={(e) => props.onChange({ ...value, effort: e.target.value })}>
          <option value="">Default{model?.defaultEffort ? ` (${model.defaultEffort})` : ''}</option>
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
          Permissions
          <select
            value={value.permission ?? ''}
            onChange={(e) => props.onChange({ ...value, permission: e.target.value })}
          >
            <option value="">Default (as configured for {vendorById(vendor).label})</option>
            {permissions.map((p) => (
              <option key={p.id} value={p.id} title={p.detail}>
                {p.label} — {p.detail}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

/**
 * The chip at the bottom right of a pane, as in the Claude desktop app's Code
 * tab: it names the session's model, effort and permission mode and opens a
 * menu to change them. A change restarts the agent with its conversation resumed.
 */
export function SessionOptionsChip(props: {
  session: Session
  status: SessionStatus
  command: string
  onApply: (launch: LaunchOptions, restart: boolean) => void
}) {
  const { session, status } = props
  const [open, setOpen] = useState<{ right: number; bottom: number } | null>(null)
  const label = launchOptionsLabel(session.vendor, session.launch)
  return (
    <>
      <button
        className="options-chip"
        title="Model, effort and permission mode. Click to change them."
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          if (open) return setOpen(null)
          const r = e.currentTarget.getBoundingClientRect()
          setOpen({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 4 })
        }}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <OptionsMenu
          session={session}
          status={status}
          command={props.command}
          position={open}
          onClose={() => setOpen(null)}
          onApply={(launch, restart) => {
            props.onApply(launch, restart)
            setOpen(null)
          }}
        />
      )}
    </>
  )
}

/** Statuses in which the agent process is running, so a change needs a restart. */
const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'quiet']
/** Statuses in which a restart would cut the agent off in the middle of something. */
const BUSY: readonly SessionStatus[] = ['working', 'needs-approval']

function OptionsMenu(props: {
  session: Session
  status: SessionStatus
  command: string
  position: { right: number; bottom: number }
  onClose: () => void
  onApply: (launch: LaunchOptions, restart: boolean) => void
}) {
  const { session, status, onClose } = props
  const [draft, setDraft] = useState<LaunchOptions>(session.launch ?? {})
  const { check } = useAgentCheck(session.vendor, props.command)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose()
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  const changed = !sameLaunchOptions(draft, session.launch)
  const running = RUNNING.includes(status)
  const resumes = Boolean(session.vendorSessionId) && canResume(session.vendor)
  const apply = (e: FormEvent) => {
    e.preventDefault()
    if (changed) props.onApply(draft, running)
  }
  return (
    <section
      ref={ref}
      className="options-menu"
      role="dialog"
      aria-label="Session options"
      style={{ right: props.position.right, bottom: props.position.bottom }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={apply}>
        <LaunchOptionFields vendor={session.vendor} check={check} value={draft} onChange={setDraft} />
        <p className="hint">
          {!running
            ? 'Used the next time this session starts.'
            : resumes
              ? 'Applying restarts the agent and resumes this conversation.'
              : 'Applying restarts the agent. Nothing has been said yet, so nothing is lost.'}
          {running && BUSY.includes(status) && <strong> It is in the middle of a turn, which will stop.</strong>}
        </p>
        <div className="row">
          <button type="submit" className="primary" disabled={!changed}>
            {running ? 'Apply and restart' : 'Save'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  )
}

const AGENT_VENDORS = VENDORS.filter((v) => hasLaunchOptions(v.id))

/** The settings screen. For now it holds one group: the agents and the command each starts with. */
export function SettingsDialog(props: {
  state: AppState
  update: (fn: (s: AppState) => AppState) => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props.onClose])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="modal-head">
          <h1 id="settings-title">Settings</h1>
          <button className="mini" aria-label="Close settings" onClick={props.onClose}>
            ×
          </button>
        </header>
        <h2>Agents</h2>
        <p className="hint">
          The command each agent starts with, as you would type it in a terminal. Leave it empty for the default. Model,
          effort and permissions are chosen per session, when you start one or from the chip at the bottom right of its
          pane.
        </p>
        <ul className="agent-rows">
          {AGENT_VENDORS.map((v) => (
            <AgentRow key={v.id} vendor={v.id} settings={props.state.settings} update={props.update} />
          ))}
        </ul>
      </section>
    </div>
  )
}

function AgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: (fn: (s: AppState) => AppState) => void }) {
  const { vendor } = props
  const command = vendorCommand(props.settings, vendor)
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const { check, recheck } = useAgentCheck(vendor, command)
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row">
      <label>
        <span className="agent-name">{vendorById(vendor).label}</span>
        <input
          value={draft}
          placeholder={vendorById(vendor).command}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="agent-status">
        <SignInNote vendor={vendor} command={command} check={check} />
        <button className="mini" onClick={recheck} disabled={!check}>
          Check again
        </button>
      </div>
    </li>
  )
}
