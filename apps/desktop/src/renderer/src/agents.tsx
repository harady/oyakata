// Vendor launch options in the UI: the model and effort fields of the new
// session form, the signed-in note, and the Agents group of the settings.

import { useCallback, useEffect, useId, useState } from 'react'
import {
  effortChoices,
  hasLaunchOptions,
  setVendorCommand,
  vendorById,
  vendorCommand,
  VENDORS,
  type AppSettings,
  type AppState,
  type LaunchOptions,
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
    </div>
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
          The command each agent starts with, as you would type it in a terminal. Leave it empty for the default. Model
          and effort are chosen per session when you start one.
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
