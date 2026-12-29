// Vendor launch options in the UI: the model, effort and permission fields of
// the new session form and of each pane's options chip, and the signed-in
// note.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  continuesConversation,
  currentWindows,
  defaultEffort,
  defaultToAskFor,
  effortChoices,
  effortLabel,
  effortModel,
  findModel,
  modelNameFromId,
  findRunningModel,
  sameModel,
  hasFastMode,
  ignoresFastMode,
  hasLaunchOptions,
  offersUpdate,
  isValidOptionValue,
  permissionChoice,
  startLaunchOptions,
  offeredPermissionChoices,
  permissionChoices,
  sameLaunchOptions,
  speedChoices,
  vendorById,
  vendorProgram,
  type AgentDefaults,
  type AgentInfo,
  type AgentUpdate,
  type CodexTurnOptions,
  type ClaudeContextBreakdown,
  type ContextUsage,
  type LaunchOptions,
  type ModelChoice,
  type Session,
  type SessionStatus,
  type VendorId,
  type VendorUsage,
  contextShown,
  claudeStreamLiveChange,
  usesAcp,
  acpCarriesPermission,
  acpStartLaunch,
  usesClaudeStream,
  codexTurnOverrides,
  usesCodexAppServer,
  sameAccountFolder,
} from '@oyakata/core'
import type { AgentCheck } from '../../shared/api'
import { OPEN_CHIP_EVENT } from './chatTerminal'
import { offerCodexSandbox, useCodexSandboxWaits } from './codexSandboxNote'
import { firstScreen } from './firstScreen'
import { sentences, t } from './i18n'
import * as terminals from './terminalPool'

/** What a running session's agent says about itself (model, effort, fast mode, context), kept current. */
export function useAgentInfo(sessionId: string): AgentInfo | undefined {
  const [info, setInfo] = useState(() => terminals.infoOf(sessionId))
  useEffect(() => {
    setInfo(terminals.infoOf(sessionId))
    return terminals.onInfo((id, next) => {
      if (id === sessionId) setInfo(next)
    })
  }, [sessionId])
  return info
}

/** How long after a check that gave no answer in time it is asked again. */
const AGAIN_AFTER_TIMEOUT_MS = 3 * 60_000

/** How long a screen has to stay open before the newer release is asked, so starting a session at once never waits for it. */
const UPDATE_ASK_AFTER_MS = 2500

/** What was last answered for each program, so a menu opened again has its line from the start. */
const updatesSeen = new Map<string, AgentUpdate | null>()

/**
 * The newer release of an agent's program than the installed one, and how it is brought: asked once for
 * each time a screen that shows the agent has stayed open a moment (and kept for hours by the app),
 * and only for a program that is installed. Asking runs the program to read its version, which
 * would slow the start of a session started right away; a menu the person opened asks at once
 * (`after` 0), and until the answer is given what was last heard, so its rows do not move under the
 * pointer. A screen says nothing until then: the program may have been updated since.
 */
export function useAgentUpdate(vendor: VendorId, command: string, installed: boolean | null | undefined, after = UPDATE_ASK_AFTER_MS): AgentUpdate | null {
  const key = `${vendor}\n${command}`
  const [answer, setAnswer] = useState<{ key: string; update: AgentUpdate | null } | null>(null)
  useEffect(() => {
    setAnswer(null)
    if (!offersUpdate(vendor) || installed !== true) return
    let live = true
    const timer = setTimeout(() => {
      void window.oyakata.agentUpdate(vendor).catch(() => null).then((update) => {
        updatesSeen.set(key, update)
        if (live) setAnswer({ key, update })
      })
    }, after)
    return () => { live = false; clearTimeout(timer) }
  }, [vendor, command, installed])
  if (installed === false) return null
  if (answer?.key === key) return answer.update
  return after === 0 ? (updatesSeen.get(key) ?? null) : null
}

/**
 * Checks a vendor CLI once per command (again by itself after one that timed out); `recheck` asks again. `reread` only
 * reads the model lists and default settings again (cheap; no command runs),
 * keeping the current result on screen meanwhile. `cwd` adds that folder's own settings.
 * `light`: for a row of a list of the agents, not one the user picked (see agentCheck.ts); a
 * recheck runs the full check. `account`: the folder of the account asked about; unset, the usual one.
 */
export function useAgentCheck(
  vendor: VendorId,
  command: string | undefined,
  cwd?: string,
  light = false,
  account?: string,
): { check: AgentCheck | null; recheck: () => void; reread: () => void } {
  const [check, setCheck] = useState<AgentCheck | null>(null)
  const [round, setRound] = useState(0)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (command === undefined || !hasLaunchOptions(vendor)) {
      setCheck(null)
      return
    }
    let live = true
    setCheck(null)
    // As the app opens, its programs are asked once the first screen is there (see firstScreen.ts).
    const end = firstScreen.after(() => {
      void window.oyakata.checkAgent(vendor, command, round > 0, cwd, light, account).then((c) => live && setCheck(c))
    })
    return () => {
      live = false
      end()
    }
  }, [vendor, command, cwd, round, light, account])
  useEffect(() => {
    if (!reads || command === undefined || !hasLaunchOptions(vendor)) return
    let live = true
    void window.oyakata.checkAgent(vendor, command, false, cwd, light, account).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
    // Only a new request reads again; the effect above covers the rest.
  }, [reads])
  const reread = useCallback(() => setReads((r) => r + 1), [])
  useEffect(() => {
    if (!check?.timedOut) return
    const timer = setTimeout(reread, AGAIN_AFTER_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [check, reread])
  // An old model list is being asked for again behind the screen: read it once it is in, so the
  // menu that is open shows it.
  useEffect(() => {
    if (!check?.renewing) return
    const timer = setTimeout(reread, 2_000)
    return () => clearTimeout(timer)
  }, [check, reread])
  return { check, recheck: useCallback(() => setRound((r) => r + 1), []), reread }
}

/** A model ID or alias by the vendor's own name for it ("opus" → "Opus 5.5"), or by what its ID spells when unknown. */
function modelName(models: readonly ModelChoice[], id: string): string {
  return t(findModel(models, id)?.label ?? modelNameFromId(id))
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
  const label = vendorProgram(vendor)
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
/** Whether an agent may be set to run without asking (see AppSettings.allowSkippingPermissions); set by the app as its settings change. */
let skippingAllowed = true
export function setSkippingAllowed(allowed: boolean): void {
  skippingAllowed = allowed
}
/** The permission modes to offer a vendor now; `keep` is one already chosen, kept in the list. */
export const offeredPermissions = (vendor: VendorId, keep?: string) => offeredPermissionChoices(vendor, skippingAllowed, keep)

export function LaunchOptionFields(props: {
  vendor: VendorId
  check: AgentCheck | null
  /** The mode it is started in when none is chosen here, where the agent's own settings do not say it. */
  startsIn?: string
  value: LaunchOptions
  onChange: (value: LaunchOptions) => void
}) {
  const listId = useId()
  const { vendor, check, value } = props
  if (!hasLaunchOptions(vendor)) return null
  const models = check?.models ?? []
  const defaults = check?.defaults
  const model = findModel(models, value.model || defaults?.model)
  const efforts = effortChoices(vendor, effortModel(vendor, models, value.model, defaults?.model))
  const effortDefault = defaultEffort(model, defaults)
  const permissions = offeredPermissions(vendor, value.permission)
  const startsIn = permissions.find((p) => p.id === props.startsIn)
  const permissionDefault = startsIn ? t(startsIn.label) : defaultPermissionName(vendor, defaults)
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
          <option value="">{effortDefault ? t('Default ({effort})', { effort: effortLabel(effortDefault.effort) }) : t('Default')}</option>
          {efforts.map((e) => (
            <option key={e} value={e}>
              {effortLabel(e)}
            </option>
          ))}
          {value.effort && !efforts.includes(value.effort) && <option value={value.effort}>{effortLabel(value.effort)}</option>}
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
              {permissionDefault ? t('Default ({mode})', { mode: permissionDefault }) : t('Default (as configured for {agent})', { agent: vendorProgram(vendor) })}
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
const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'background', 'quiet']
/** Statuses in which a restart would cut the agent off in the middle of something. */
const BUSY: readonly SessionStatus[] = ['working', 'needs-approval']

/** `permissionChosen`: the permission mode itself was picked (see setLaunchOptions). */
type ApplyOptions = (launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => void

/** OpenCode names its models, effort levels and primary agents once the session opens. */
export function AcpSessionOptions({ sessionId }: { sessionId: string }) {
  const options = useAgentInfo(sessionId)?.acpOptions
  if (!options?.length) return null
  return (
    <>
      {options.map((option) => (
        <ChipMenu key={option.id} className="acp-option-chip" title={option.name} scrolls
          label={option.choices.find((c) => c.value === option.current)?.name ?? option.current}>
          {(close) => (
            <MenuList>
              {option.choices.map((choice) => (
                <MenuItem key={choice.value} label={choice.name} checked={choice.value === option.current} onPick={() => {
                  void window.oyakata.acpSetOptions(sessionId, { config: [{ configId: option.id, value: choice.value }] })
                  close()
                }} />
              ))}
            </MenuList>
          )}
        </ChipMenu>
      ))}
    </>
  )
}

/**
 * The chips at the bottom right of a pane: one for the model and effort, one for the permission mode. Each opens a
 * list; picking an item applies it at once. The agent is restarted with its
 * conversation resumed, because vendor CLIs take these only when they start.
 */
export function SessionOptionsChips(props: {
  session: Session
  status: SessionStatus
  command: string
  recentModels?: readonly string[]
  /** A draft whose start button starts a chat. */
  startsAsChat?: boolean
  onApply: ApplyOptions
  /** Opens a terminal with the command that updates the agent typed: offered at the top of the model menu. */
  onUpdate?: (step: AgentUpdate['step']) => void
}) {
  const { session, status } = props
  const launch = session.launch ?? {}
  const running = RUNNING.includes(status)
  const apply = (next: LaunchOptions, permissionChosen = false) => {
    if (sameLaunchOptions(next, session.launch)) return true
    // A chat-only session takes a new model or permission mode as it runs (Claude Code at once,
    // Codex with its next turn), so nothing is cut off. A chat over ACP takes what its agent can at
    // once and is started again with the rest only once the turn has ended (see restartAfterTurn).
    const live = usesAcp(session) ||
      (usesClaudeStream(session) ? claudeStreamLiveChange(session.launch, next) !== null : usesCodexAppServer(session) && codexTurnOverrides(session.launch, next) !== null)
    if (running && !live && BUSY.includes(status) && !confirm(t('The agent is in the middle of a turn. Restart it now with this change? The turn will stop.'))) {
      return false
    }
    props.onApply(next, running, permissionChosen)
    return true
  }
  // A chat of an agent run over ACP offers only the modes it can carry. One already running keeps
  // the mode it has listed; a draft shows what its chat would start with.
  const asChat = session.draft && props.startsAsChat ? { vendor: session.vendor, chatOnly: true as const } : session
  const shown = session.draft ? acpStartLaunch(asChat, launch) : launch
  const permissions = offeredPermissions(session.vendor, shown.permission).filter((p) => !usesAcp(asChat) || p.id === shown.permission || acpCarriesPermission(session.vendor, p.id))
  const permission = permissionChoice(session.vendor, shown)
  // The chips name what the agent actually starts with, its own defaults included, as Claude Code's chips do.
  const { check, reread } = useAgentCheck(session.vendor, props.command, session.cwd, false, session.account?.folder)
  const models = check?.models ?? []
  const defaults = check?.defaults
  const info = useAgentInfo(session.id)
  // With no model chosen here, a running agent's chip names the model it says it runs: it may have been
  // switched inside the agent (/model), which the default says nothing of. A model chosen here is what
  // the chip shows at once (the agent says so only with its next reply). The next start is unchanged.
  const modelId = launch.model ?? (running && !session.draft ? info?.modelSet ?? info?.model : undefined) ?? defaults?.model
  const effort = launch.effort ?? (running && !session.draft ? info?.effort : undefined) ?? defaultEffort(findRunningModel(models, modelId), defaults)?.effort
  // A model the lists do not name (one the agent switched to itself) goes by the name the agent gives it.
  const shownModel = !modelId ? t('Default model') : findModel(models, modelId) ? modelName(models, modelId) : (info?.model === modelId && info.modelName) || modelNameFromId(modelId)
  // Not beside a model that runs at standard speed all the same. The default is not taken for one: with
  // fast mode on, Claude Code can start another model than its default, so only what it runs is.
  const fast = hasFastMode(session.vendor) && (launch.fast ?? info?.fast ?? false) &&
    !ignoresFastMode(findModel(models, launch.model ?? (running ? info?.modelSet ?? info?.model : undefined)))
  // Codex: the speed tier chosen, by the name the model's own list gives it ("Fast").
  const speedName = launch.speed ? t(speedChoices(models, modelId).find((s) => s.id === launch.speed)?.label ?? launch.speed) : undefined
  const permissionDefault = defaultPermissionName(session.vendor, defaults)
  const serverRunning = running && usesCodexAppServer(session)
  const [snapshot, setSnapshot] = useState<AgentInfo | null>(null)
  useEffect(() => {
    let current = true
    setSnapshot(null)
    if (serverRunning && session.vendorSessionId) {
      void window.oyakata.readCodexInfo(session.vendorSessionId, session.id).then((s) => current && setSnapshot(s))
    }
    return () => { current = false }
  }, [serverRunning, session.id, session.vendorSessionId])
  const sandboxWaits = useCodexSandboxWaits(session.id)
  const active = info?.codexActivePermission ?? snapshot?.codexActivePermission ?? info?.permission ?? snapshot?.permission
  const activeMode = permissionChoices(session.vendor).find((p) => p.id === active)
  // A workspace whose commands reach the network, as Codex says its turns run.
  const network = session.vendor === 'codex' && running && !session.draft && (info?.codexNetwork ?? snapshot?.codexNetwork) === true
  const withNetwork = (label: string) => (network ? t('{mode}, network on', { mode: label }) : label)
  const activeLabel = activeMode ? withNetwork(t(activeMode.label)) : active === 'custom' ? withNetwork(t('Custom permissions')) : t('Checking permissions…')
  // A Codex terminal whose turn Codex reviewed itself: the mode chosen for its start is not what it runs in.
  const terminalCustom = session.vendor === 'codex' && running && !session.draft && info?.permission === 'custom'
  const queuedPermission = info?.codexNextPermission === undefined ? snapshot?.codexNextPermission : info.codexNextPermission
  const pendingMode = serverRunning && permissionChoices(session.vendor).find((p) => p.id === queuedPermission && p.id !== active)
  // A running Codex chat takes a model, effort or speed chosen here with its next turn: the chip names
  // what its turns run with now, and beside it what the next one takes.
  const turnOptions = info?.codexTurnOptions ?? snapshot?.codexTurnOptions
  const pendingTurn = serverRunning && turnOptions?.next ? turnOptions : null
  const optionsLabel = (o: CodexTurnOptions) => [
    o.model ? (findModel(models, o.model) ? modelName(models, o.model) : o.model) : t('Default model'),
    o.effort && effortLabel(o.effort),
    // A tier its model does not offer is not one it runs with.
    o.speed && (!findModel(models, o.model) || speedChoices(models, o.model).some((c) => c.id === o.speed))
      ? t(speedChoices(models, o.model).find((c) => c.id === o.speed)?.label ?? o.speed) : null,
  ].filter(Boolean).join(' · ')
  // An empty speed in what comes next: standard speed, in place of what runs now.
  const nextTurnLabel = pendingTurn?.next ? optionsLabel({ ...pendingTurn.now, ...Object.fromEntries(Object.entries(pendingTurn.next).filter(([, v]) => v !== undefined)) }) : null
  // Claude Code, once running, names the mode it runs in (its answer to the hello, its screen): the
  // chip shows that, not what was chosen or read from its settings, which its own settings or the
  // flags of its command can override. Until it has said, the chip says it is checking.
  const claudeSays = session.vendor === 'claude' && running && !session.draft
  const stoppedSkipping = session.vendor === 'claude' && terminals.stoppedForSkipping(session.id)
  // The chip shows the mode the agent runs in; its next start is never looser than chosen. On the
  // New session page the chips show what is chosen, and it starts with that (see startDraft).
  const next = session.draft ? launch : startLaunchOptions(session)
  const nextPermission = next?.permission === launch.permission ? null : permissionChoice(session.vendor, next)
  const nextLabel = next?.permission === launch.permission ? null : nextPermission ? t(nextPermission.label) : (permissionDefault ?? t('Default permissions'))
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
  const contextRequest = request.which === 'context' ? request.n : 0
  return (
    <>
      {(info?.context || contextRequest > 0) && <ContextChip session={session} status={props.status} context={info?.context} openRequest={contextRequest} />}
      <ChipMenu
        className="model-chip"
        label={pendingTurn ? optionsLabel(pendingTurn.now) : [shownModel, effort && effortLabel(effort), fast ? t('Fast') : null, speedName ?? null].filter(Boolean).join(' · ')}
        title={t('Model and effort')}
        fits
        onOpen={reread}
        openRequest={modelRequest}
      >
        {(close, byKeys) => (
          <ModelMenu session={session} check={check} running={running} apply={apply} close={close}
            recentModels={props.recentModels} command={props.command} onUpdate={props.onUpdate}
            startWithEffort={byKeys && request.which === 'effort'} info={info} />
        )}
      </ChipMenu>
      {/* Cut short in a narrow pane, its words are in its tooltip too. */}
      {nextTurnLabel && <span className="chip-note" title={`${t('Next turn: {mode}', { mode: nextTurnLabel })}\n${t('To use it now, stop this turn.')}`}>{t('Next turn: {mode}', { mode: nextTurnLabel })}</span>}
      {permissions.length > 0 && (
        <ChipMenu
          className="permission-chip"
          scrolls
          label={stoppedSkipping ? t('Stopped: bypass permissions not allowed') : serverRunning || claudeSays || terminalCustom ? activeLabel
            : withNetwork(permission ? t(permission.label) : (permissionDefault ?? t('Default permissions')))}
          title={stoppedSkipping ? t('Claude Code would run in Bypass permissions, which Settings do not allow, so it was stopped. Check the command for Claude Code in Settings.') : t('Permission mode')}
          onOpen={reread}
          openRequest={request.which === 'permission' ? request.n : 0}
        >
          {(close) => (
            <MenuList>
              <MenuItem
                checked={!permission}
                label={permissionDefault ? t('Default ({mode})', { mode: permissionDefault }) : t('Default')}
                detail={t('As configured for {agent}', { agent: vendorProgram(session.vendor) })}
                onPick={() => apply({ ...launch, permission: undefined }, true) && close()}
              />
              {permissions.map((p, i) => (
                <MenuItem
                  key={p.id}
                  digit={i + 1}
                  checked={permission?.id === p.id}
                  label={t(p.label)}
                  detail={t(p.detail)}
                  note={sandboxWaits && p.id === 'workspace-write' ? t('Reads only until the sandbox is set up') : undefined}
                  onPick={() => {
                    // Chosen by hand, a workspace that only reads offers the set-up it waits for again.
                    if (session.vendor === 'codex' && p.id === 'workspace-write') offerCodexSandbox()
                    if (apply({ ...launch, permission: p.id }, true)) close()
                  }}
                />
              ))}
              <RestartNote session={session} running={running} />
            </MenuList>
          )}
        </ChipMenu>
      )}
      {pendingMode && <span className="chip-note" title={`${t('Next turn: {mode}', { mode: t(pendingMode.label) })}\n${t('To use it now, stop this turn.')}`}>{t('Next turn: {mode}', { mode: t(pendingMode.label) })}</span>}
      {permissions.length > 0 && nextLabel && (
        <span className="chip-note" title={t('It is never started looser than the mode chosen for it')}>
          {t('Next start: {mode}', { mode: nextLabel })}
        </span>
      )}
    </>
  )
}

/** Tokens for people: 1,234 below ten thousand, then 12k, 1.2M. */
function tokenCount(n: number): string {
  if (n < 10_000) return n.toLocaleString('en-US')
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '')}M`
}

/** A ring that fills as the context does. */
function ContextRing(props: { percent: number }) {
  const r = 5
  const length = 2 * Math.PI * r
  return (
    <svg className="context-ring" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r={r} fill="none" strokeWidth="2" className="ring-back" />
      <circle
        cx="6"
        cy="6"
        r={r}
        fill="none"
        strokeWidth="2"
        className="ring-fill"
        strokeDasharray={`${(length * props.percent) / 100} ${length}`}
        transform="rotate(-90 6 6)"
      />
    </svg>
  )
}

function shortTokens(n: number): string {
  if (n < 1000) return String(n)
  return n < 999_950 ? `${Math.round(n / 100) / 10}k` : `${Math.round(n / 100_000) / 10}M`
}

/** Mounted only while the menu is open. Keep the last count until the chat has a breakdown. */
function ClaudeContextDetails({ sessionId, onPercent, children }: { sessionId: string; onPercent: (percent: number | undefined) => void; children: ReactNode }) {
  const [usage, setUsage] = useState<ClaudeContextBreakdown | null>(null)
  useEffect(() => {
    let live = true
    void window.oyakata.streamContext(sessionId).then((reply) => {
      if (!live) return
      setUsage(reply)
      onPercent(reply?.percent)
    }, () => {}) // A stopped chat can still show the last count.
    return () => { live = false; onPercent(undefined) }
  }, [sessionId, onPercent])
  if (!usage) return children
  const { used, size, percent, categories } = usage
  const rows = (deferred: boolean) => categories.filter((row) => row.deferred === deferred).map(({ name, tokens }, i) => (
    <div className="context-row" key={i}>
      <span>{name}</span>
      <span>{deferred ? shortTokens(tokens) : `${Math.round((tokens / size) * 1000) / 10}%`}</span>
    </div>
  ))
  const deferred = rows(true)
  return (
    <div className="context-breakdown">
      <div className="context-heading">
        <strong>{t('Context')}</strong>
        <span>{shortTokens(used)}/{shortTokens(size)} ({percent}%)</span>
      </div>
      <div className="context-track" aria-hidden="true">
        <div style={{ width: `${Math.max(0, Math.min(percent, 100))}%` }} />
      </div>
      {rows(false)}
      {deferred.length > 0 && (
        <div className="context-deferred">
          <p>{t('Loaded on demand. Not included in usage.')}</p>
          {deferred}
        </div>
      )}
    </div>
  )
}

/** How full the session's context window is, with the agent's own command to make room. */
function ContextChip(props: { session: Session; status: SessionStatus; context?: ContextUsage; openRequest: number }) {
  const { session, context } = props
  const stream = usesClaudeStream(session)
  const canCompact = session.vendor === 'claude' || session.vendor === 'codex'
  // While open, the menu's fresh count can differ from the last reply's input token count.
  const [menuPercent, setMenuPercent] = useState<number>()
  const shown = context && contextShown(context)
  const percent = menuPercent ?? shown?.percent ?? 0
  const level = percent >= 90 ? 'full' : percent >= 70 ? 'filling' : ''
  const codex = usesCodexAppServer(session)
  const size = shown && (shown.about ? t('about {size}', { size: tokenCount(shown.size) }) : tokenCount(shown.size))
  // Typed into a question or an approval, the command would answer it.
  const cannotReport = !RUNNING.includes(props.status)
    ? t('{agent} is not running', { agent: vendorProgram(session.vendor) })
    : BUSY.includes(props.status) ? t('Available when this turn ends') : undefined
  const answersInstead = props.status === 'needs-approval' && !stream && !codex
  const count = (
    <p className="menu-note">
      {context && size ? t(context.compacted ? 'About {used} of {size} tokens after compacting. The next reply gives the full count.' : '{used} of {size} tokens of context used', { used: tokenCount(context.used), size }) : t('Context usage has not been reported yet')}
    </p>
  )
  return (
    <ChipMenu
      className={`context-chip ${level}`}
      scrolls
      label={
        context || menuPercent !== undefined ? <><ContextRing percent={percent} />{percent}%</> : t('Context')
      }
      title={t('Context')}
      openRequest={props.openRequest}
    >
      {(close) => (
        <MenuList>
          {stream ? <ClaudeContextDetails key={session.id} sessionId={session.id} onPercent={setMenuPercent}>{count}</ClaudeContextDetails> : count}
          {codex && <CodexContextDetails conversationId={session.vendorSessionId} account={session.account?.folder} />}
          {session.vendor === 'claude' && <hr />}
          {canCompact && (
            <MenuItem
              label={stream ? t('Compact conversation') : t('Compact the conversation')}
              hint={session.vendor === 'claude' ? '/compact' : undefined}
              detail={answersInstead ? t('Available when this turn ends') : session.vendor === 'codex' ? '/compact' : undefined}
              unavailable={answersInstead}
              onPick={() => {
                close()
                terminals.sendMessage(session.id, '/compact', session.vendor)
              }}
            />
          )}
          {session.vendor === 'claude' && !stream && (
            <MenuItem
              label={t('See what fills it')}
              hint="/context"
              detail={cannotReport ?? t('Its report stays in the conversation and takes up some of the context')}
              unavailable={cannotReport !== undefined}
              onPick={() => {
                close()
                terminals.sendMessage(session.id, '/context', session.vendor)
              }}
            />
          )}
        </MenuList>
      )}
    </ChipMenu>
  )
}

/** Reads the same usage snapshot as the bottom bar without starting another background reader. */
function CodexContextDetails(props: { conversationId?: string; account?: string }) {
  const [usage, setUsage] = useState<VendorUsage | undefined>()
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let live = true
    let changed = false
    const update = (list: VendorUsage[]) => {
      setUsage(list.find((item) => item.vendor === 'codex' && sameAccountFolder(item.account, props.account)))
      setLoaded(true)
    }
    const off = window.oyakata.onUsage((list) => {
      changed = true
      update(list)
    })
    void window.oyakata.readUsage({}).then((list) => {
      if (live && !changed) update(list)
    }, () => {
      if (live && !changed) setLoaded(true)
    })
    return () => {
      live = false
      off()
    }
  }, [props.account])
  const id = props.conversationId
  const windows = usage?.state === 'ok' ? currentWindows(usage, Date.now()) : []
  return (
    <>
      {id ? (
        <button type="button" role="menuitem" className="menu-item" title={id} onClick={() => window.oyakata.copyText(id)}>
          <span className="mi-text">
            <span className="mi-label">{t('Copy conversation ID')}</span>
            <span className="mi-detail">{id}</span>
          </span>
        </button>
      ) : (
        <p className="menu-note">{t('Conversation ID has not been assigned yet')}</p>
      )}
      {windows.length ? windows.map((window) => (
        <p className="menu-note" key={window.label}>{t('{label} · {percent}% used', { label: t(window.label), percent: Math.round(window.usedPercent) })}</p>
      )) : (
        <p className="menu-note">{!loaded ? t('Reading usage…') : usage?.state === 'signed-out' ? t('Not signed in') : usage?.state === 'no-limits' ? t('No limits reported') : t('Usage unavailable')}</p>
      )}
    </>
  )
}

export { OPEN_CHIP_EVENT } from './chatTerminal'

/** A chip that opens a menu above itself, aligned to its right edge. Escape or a click outside closes it. */
export function ChipMenu(props: {
  ariaLabel?: string
  className: string
  label: ReactNode
  title: string
  /** Shown, but there is nothing to choose yet. */
  disabled?: boolean
  onOpen?: () => void
  /** Opens the menu each time it changes (a shortcut asked for it); 0 does nothing. */
  openRequest?: number
  /** `byKeys`: this time the menu was opened by its shortcut. */
  children: (close: () => void, byKeys: boolean) => ReactNode
  /** The menu opens below the chip (one near the top of the window), not above it. */
  below?: boolean
  /** Opened from its chip, it gives the keyboard back to the chip when one of its items is chosen. */
  returns?: boolean
  /** If set, flip the menu above the chip when there is less than this much room below. */
  minRoomBelow?: number
  /** A long list: the menu keeps inside the window and scrolls within itself. Not for menus with submenus (they would be clipped). */
  scrolls?: boolean
  /** The menu keeps inside the window by scrolling its `.menu-scroll` part; its submenus stay unclipped. */
  fits?: boolean
}) {
  const [at, setAt] = useState<{ right: number; bottom?: number; top?: number; byKeys: boolean; maxHeight?: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // Where the keyboard was before the menu opened, to give it back on closing.
  const back = useRef<HTMLElement | null>(null)
  /** `giveBack`: return the keyboard to where it was (not when a click elsewhere closed the menu). */
  const close = useCallback((giveBack = true) => {
    setAt(null)
    const el = props.returns && menu.current?.contains(document.activeElement) ? button.current : back.current
    back.current = null
    // A second menu can open on the next key press. It must remember the restored focus.
    if (giveBack && el?.isConnected) el.focus()
  }, [props.returns])
  const open = (byKeys: boolean) => {
    const r = button.current?.getBoundingClientRect()
    if (!r) return
    back.current = document.activeElement instanceof HTMLElement && document.activeElement !== button.current ? document.activeElement : null
    const below = props.below && window.innerHeight - r.bottom >= (props.minRoomBelow ?? 0)
    // The room on the side it opens to, less a margin from the window's edge.
    const maxHeight = props.scrolls || props.fits ? Math.max(120, (below ? window.innerHeight - r.bottom : r.top) - 4 - 8) : undefined
    setAt(below ? { right: window.innerWidth - r.right, top: r.bottom + 4, byKeys, maxHeight } : { right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 4, byKeys, maxHeight })
    // The agent's settings may have changed since; read them again.
    props.onOpen?.()
  }
  useEffect(() => {
    if (props.openRequest) open(true)
    // Only a new request opens it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.openRequest])
  // Once visible, the menu already owns the keyboard, including Escape.
  useLayoutEffect(() => {
    if (!at) return
    // Capture phase, and kept from going further: Esc must close the menu, not reach a terminal and stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close(false)
    window.addEventListener('keydown', onKey, true)
    // Capture phase: the chips stop mousedown from reaching the pane, which would also hide it from here.
    window.addEventListener('mousedown', onDown, true)
    const list = menu.current?.querySelector('.submenu') ?? menu.current
    const item = list?.querySelector<HTMLElement>('.menu-item[aria-checked="true"]') ?? list?.querySelector<HTMLElement>('.menu-item')
    item?.focus()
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
        aria-label={props.ariaLabel}
        title={props.title}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={props.disabled}
        onClick={() => (at ? close() : open(false))}
        // A click must not move the keyboard to the chip: the menu takes it, then gives it back.
        onMouseDown={(e) => e.preventDefault()}
      >
        {props.label}
      </button>
      {at && (
        <div
          className={props.scrolls ? 'options-menu scrolls' : props.fits ? 'options-menu fits' : 'options-menu'}
          role="menu"
          aria-label={props.title}
          style={{ right: at.right, bottom: at.bottom, top: at.top, maxHeight: at.maxHeight, ['--room' as string]: at.maxHeight === undefined ? undefined : `${at.maxHeight}px` }}
          ref={menu}
          onKeyDown={(e) => menuKeys(e.nativeEvent)}
        >
          {props.children(close, at.byKeys)}
        </div>
      )}
    </div>
  )
}

/**
 * Keys in a menu (or submenu) that has the keyboard: up and down arrows move between its items,
 * 1 to 9 pick the item with that number, right opens a submenu and left goes back from it.
 */
export function menuKeys(e: KeyboardEvent): void {
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.keyCode === 229) return
  // Typing in a box of the menu (a model ID) is typing: its digits pick nothing.
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const list = current?.closest('[role="menu"]')
  if (!list) return
  const items = [...list.querySelectorAll<HTMLElement>('.menu-item')].filter((i) => i.closest('[role="menu"]') === list)
  if (/^[1-9]$/.test(e.key)) {
    const item = items.find((i) => i.dataset.digit === e.key)
    if (!item) return
    e.preventDefault()
    item.click()
    return
  }
  if (e.key === 'ArrowRight' && current?.getAttribute('aria-haspopup') === 'menu') {
    e.preventDefault()
    if (current.getAttribute('aria-expanded') !== 'true') current.click()
    // Into the submenu once it is shown, onto its current choice.
    setTimeout(() => {
      const sub = current.parentElement?.querySelector<HTMLElement>('[role="menu"]')
      ;(sub?.querySelector<HTMLElement>('.menu-item[aria-checked="true"]') ?? sub?.querySelector<HTMLElement>('.menu-item'))?.focus()
    }, 0)
    return
  }
  if (e.key === 'ArrowLeft' && list.classList.contains('submenu')) {
    const opener = list.parentElement?.querySelector<HTMLElement>(':scope > .menu-item')
    if (!opener) return
    e.preventDefault()
    opener.focus()
    opener.click()
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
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
  /** A line of its own under the detail: why the item does not do all it says just now. */
  note?: string
  checked?: boolean
  hint?: string
  /** Picked by this number key (1 to 9) while the menu has the keyboard; shown as its hint. */
  digit?: number
  arrow?: boolean
  /** With `arrow`: whether the submenu it opens is shown. */
  expanded?: boolean
  /** Switches something on or off (checked when on), rather than choosing one of several. */
  toggle?: boolean
  /** Shown but not to be picked, its `detail` saying why. It keeps its place in the keyboard's order. */
  unavailable?: boolean
  onPick: () => void
  onHover?: () => void
}) {
  const digit = props.digit && props.digit <= 9 ? String(props.digit) : undefined
  const hint = props.hint ?? digit
  return (
    <button
      className="menu-item"
      role={props.arrow ? 'menuitem' : props.toggle ? 'menuitemcheckbox' : 'menuitemradio'}
      aria-checked={props.arrow ? undefined : Boolean(props.checked)}
      aria-haspopup={props.arrow ? 'menu' : undefined}
      aria-expanded={props.arrow ? Boolean(props.expanded) : undefined}
      data-digit={digit}
      aria-keyshortcuts={digit}
      aria-disabled={props.unavailable || undefined}
      onClick={props.unavailable ? undefined : props.onPick}
      onMouseEnter={props.onHover}
    >
      <span className="mi-text">
        <span className="mi-label">{props.label}</span>
        {props.detail && <span className="mi-detail">{props.detail}</span>}
        {props.note && <span className="mi-detail mi-note">{props.note}</span>}
      </span>
      {/* A number is a key to press, not part of the name. */}
      {hint && (
        <span className="mi-hint" aria-hidden={props.hint ? undefined : true}>
          {hint}
        </span>
      )}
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
  const resumes = continuesConversation(props.session)
  return (
    <p className="menu-note">
      {!props.running
        ? t('Used the next time this session starts.')
        : usesCodexAppServer(props.session)
          ? t('Used from its next turn.')
          : resumes
          ? t('A change restarts the agent and resumes this conversation.')
          : t('A change restarts the agent.')}
    </p>
  )
}

/** A model list longer than this gets a search box. */
const SEARCH_MODELS_OVER = 12

/**
 * Models as a list (number keys pick them), then Effort and Other model as
 * submenus that open to the left. "Default" and each alias say which model
 * they are now ("Default (Opus 5.5)", "Opus 5.5"). The list holds the newest of each family; older ones are under Other model.
 */
function ModelMenu(props: {
  session: Session
  check: AgentCheck | null
  running: boolean
  apply: (next: LaunchOptions) => boolean
  close: () => void
  recentModels?: readonly string[]
  command: string
  onUpdate?: (step: AgentUpdate['step']) => void
  /** Opens with the effort list showing (its shortcut, Ctrl+Shift+E). */
  startWithEffort?: boolean
  /** What the running agent says about itself (its fast mode, when the session has not chosen one). */
  info?: AgentInfo
}) {
  const { session, check, apply, close } = props
  const launch = session.launch ?? {}
  const agent = vendorProgram(session.vendor)
  const [sub, setSub] = useState<'effort' | 'other' | null>(props.startWithEffort ? 'effort' : null)
  const [custom, setCustom] = useState('')
  const [query, setQuery] = useState('')
  const all = check?.models ?? []
  // A long list gets a search box on top; a short one stays as it is.
  const searchable = all.length > SEARCH_MODELS_OVER
  const searchBox = useRef<HTMLInputElement>(null)
  // The menu puts the keyboard on its checked item as it opens; a long list is for typing instead.
  useEffect(() => {
    if (!searchable || props.startWithEffort) return
    const timer = setTimeout(() => searchBox.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [searchable, props.startWithEffort])
  const needle = searchable ? query.trim().toLowerCase() : ''
  const found = needle ? all.filter((m) => t(m.label).toLowerCase().includes(needle) || m.id.toLowerCase().includes(needle)) : []
  const models = all.filter((m) => !m.more)
  const others = all.filter((m) => m.more)
  // What an ID looks like: Claude Code's own way to ask for a longer context, else one it lists.
  const example = session.vendor === 'claude' ? 'opus[1m]' : all[0]?.id
  // Only a model the list above does not show: that list already holds the newest of each family.
  const recent = (props.recentModels ?? []).flatMap((id) => all.find((m) => m.id === id && m.more) ?? [])
  const defaults = check?.defaults
  // The model that runs: the chosen one, else the one the agent says it runs (a conversation resumed, or
  // switched inside the agent, can be on another than the default), else the agent's default.
  const runs = launch.model ?? (props.running && !session.draft ? props.info?.modelSet ?? props.info?.model : undefined)
  const runsDefault = !launch.model && (!runs || !defaults?.model || sameModel(all, runs, defaults.model))
  // One chosen here is checked as it was chosen: `opus[1m]` is not the list's `opus`. The agent's own word is matched loosely.
  const checkedModel = runsDefault || !runs ? undefined : (launch.model ? findModel(all, runs) : findRunningModel(all, runs))?.id ?? runs
  const current = findRunningModel(all, runs ?? defaults?.model)
  const efforts = effortChoices(session.vendor, effortModel(session.vendor, all, runs && (findRunningModel(all, runs)?.id ?? runs), defaults?.model))
  const effortDefault = defaultEffort(current, defaults)
  const effortRuns = launch.effort ?? (props.running && !session.draft ? props.info?.effort : undefined)
  const effortIsDefault = !launch.effort && (!effortRuns || !effortDefault || effortRuns === effortDefault.effort)
  const conversation = !session.draft && !!session.vendorSessionId && !session.clearedAt
  // Antigravity picks its model itself, on its side: what its settings say is nothing, and what it ran last time is its own word.
  const ownDefault = session.vendor === 'antigravity'
  // A chosen model that is not in the main list (one from Other model, or typed in) is shown there too.
  const chosenElsewhere = checkedModel && check && !models.some((m) => m.id === checkedModel)
    ? (all.find((m) => m.id === checkedModel)?.label ?? ((!launch.model && props.info?.model === checkedModel && props.info.modelName) || modelNameFromId(checkedModel))) : null
  const pickModel = (model: string | undefined) => {
    // Another model may not take the same effort levels; keep the effort only when it does.
    const next = effortModel(session.vendor, all, model, defaults?.model)
    const keepEffort = launch.effort && effortChoices(session.vendor, next).includes(launch.effort)
    // Likewise the speed tier, when the other model does not offer it.
    const keepSpeed = launch.speed && speedChoices(all, model ?? defaults?.model).some((s) => s.id === launch.speed)
    if (!apply({ ...launch, model, effort: keepEffort ? launch.effort : undefined, speed: keepSpeed ? launch.speed : undefined })) return
    if (model && all.some((choice) => choice.id === model)) window.oyakata.rememberModel(session.vendor, model)
    close()
  }
  // Antigravity picks its own, so there is none to name. One not running says nothing of its model:
  // its conversation may be on another, so the default is named for its next start.
  const pickDefault = () => pickModel(ownDefault ? undefined
    : defaultToAskFor({ conversation, chosen: launch.model, runsDefault: runsDefault && props.running, byDefault: defaults?.model }))
  const update = useAgentUpdate(session.vendor, props.command, props.onUpdate ? check?.installed : false, 0)
  const fast = launch.fast ?? props.info?.fast ?? false
  // The model chosen or running, when fast mode does nothing for it (see the chip).
  const notFast = [findModel(all, launch.model ?? (props.running ? props.info?.modelSet ?? props.info?.model : undefined))].find(ignoresFastMode)
  const speeds = speedChoices(all, launch.model ?? defaults?.model)
  return (
    <MenuList>
      {update && (
        <>
          <MenuItem
            label={t('Update {agent}', { agent })}
            detail={sentences(t('{agent} {version} is available.', { agent, version: update.version }), t('Opens a terminal with the command typed. You press Enter.'))}
            onPick={() => { close(); props.onUpdate?.(update.step) }}
            onHover={() => setSub(null)}
          />
          <hr />
        </>
      )}
      {searchable && (
        <input
          type="search"
          className="menu-search"
          ref={searchBox}
          value={query}
          spellCheck={false}
          placeholder={t('Search models')}
          aria-label={t('Search models')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && found[0]) {
              e.preventDefault()
              pickModel(found[0].id)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              // The first row after the box: a match, or with the box empty the first model (not the update row above it).
              const box = e.currentTarget
              const rows = [...(box.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('.menu-item') ?? [])]
              rows.find((row) => box.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)?.focus()
            }
          }}
        />
      )}
      {needle ? (
        found.length ? (
          <div data-found className="menu-scroll">
            {found.map((m) => (
              <MenuItem key={m.id} label={t(m.label)} detail={m.id !== m.label ? m.id : undefined} checked={checkedModel === m.id} onPick={() => pickModel(m.id)} />
            ))}
          </div>
        ) : (
          <p className="menu-note">{t('No models match.')}</p>
        )
      ) : (
      <div className="menu-scroll">
      {recent.length > 0 && (
        <div role="group" aria-label={t('Recent models')}>
          <p className="menu-note" aria-hidden="true">{t('Recent models')}</p>
          {recent.map((m) => (
            <MenuItem key={m.id} label={t(m.label)}
              checked={checkedModel === m.id} onPick={() => pickModel(m.id)} onHover={() => setSub(null)} />
          ))}
          <hr />
        </div>
      )}
      <MenuItem
        label={defaults?.model ? t('Default ({model})', { model: modelName(all, defaults.model) }) : t('Default')}
        detail={ownDefault ? t('Chosen by {agent}', { agent }) : t('As configured for {agent}', { agent })}
        checked={runsDefault}
        onPick={pickDefault}
        onHover={() => setSub(null)}
      />
      {!check && <p className="menu-note">{t('Loading models…')}</p>}
      {models.map((m, i) => (
        <MenuItem
          key={m.id}
          label={t(m.label)}
          checked={checkedModel === m.id}
          digit={i + 1}
          onPick={() => pickModel(m.id)}
          onHover={() => setSub(null)}
        />
      ))}
      {chosenElsewhere && <MenuItem label={t(chosenElsewhere)} checked onPick={close} onHover={() => setSub(null)} />}
      </div>
      )}
      <hr />
      <div className="submenu-anchor">
        <MenuItem
          label={t('Effort')}
          hint={effortRuns && !effortIsDefault ? effortLabel(effortRuns) : effortDefault ? t('Default ({effort})', { effort: effortLabel(effortDefault.effort) }) : t('Default')}
          arrow
          expanded={sub === 'effort'}
          // Opens: pointing at it has opened it already, and a click must not close it again.
          onPick={() => setSub('effort')}
          onHover={() => setSub('effort')}
        />
        {sub === 'effort' && (
          <div className="options-menu submenu" role="menu" aria-label={t('Effort')}>
            <MenuList>
              <MenuItem
                label={effortDefault ? t('Default ({effort})', { effort: effortLabel(effortDefault.effort) }) : t('Default')}
                detail={
                  effortDefault?.from === 'settings'
                    ? ownDefault ? t('Chosen by {agent}', { agent }) : t('As configured for {agent}', { agent })
                    : effortDefault && current
                      ? t('Default for {model}', { model: t(current.label) })
                      : undefined
                }
                checked={effortIsDefault}
                // Running at another level with none chosen here: the default is named, as unset would change nothing.
                onPick={() => apply({ ...launch, effort: effortIsDefault || launch.effort ? undefined : effortDefault?.effort }) && close()}
              />
              {efforts.map((e, i) => (
                <MenuItem
                  key={e}
                  label={effortLabel(e)}
                  // Persistent keeps Codex at a task for hours, so it says so before it is picked.
                  detail={e === 'persistent' ? t('Keeps working for hours. Uses a lot of your usage.') : undefined}
                  digit={i + 1}
                  checked={!effortIsDefault && effortRuns === e}
                  onPick={() => apply({ ...launch, effort: e }) && close()}
                />
              ))}
            </MenuList>
          </div>
        )}
      </div>
      <div className="submenu-anchor">
        <MenuItem label={t('Other model')} arrow expanded={sub === 'other'} onPick={() => setSub('other')} onHover={() => setSub('other')} />
        {sub === 'other' && (
          <div
            className="options-menu submenu"
            role="dialog"
            aria-label={t('Other model')}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' || e.nativeEvent.isComposing || !(e.target instanceof HTMLButtonElement) || !e.target.matches('.menu-item')) return
              e.preventDefault()
              e.stopPropagation()
              setSub(null)
              e.currentTarget.parentElement?.querySelector<HTMLElement>(':scope > .menu-item')?.focus()
            }}
          >
            {others.length > 0 && (
              <>
                <div className="menu-list" role="menu" aria-label={t('Other model')}>
                  {others.map((m, i) => (
                    <MenuItem key={m.id} label={t(m.label)} digit={i + 1} checked={checkedModel === m.id} onPick={() => pickModel(m.id)} />
                  ))}
                </div>
                <hr />
              </>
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
                <input autoFocus value={custom} spellCheck={false} placeholder={example && t('for example {model}', { model: example })} onChange={(e) => setCustom(e.target.value)} />
              </label>
              <button type="submit" className="primary" disabled={!isValidOptionValue(custom.trim())}>
                {t('Use this model')}
              </button>
            </form>
          </div>
        )}
      </div>
      {hasFastMode(session.vendor) && (
        <MenuItem
          label={t('Fast mode')}
          detail={notFast ? t('{model} runs at standard speed, even with this on', { model: t(notFast.label) }) : t('Faster replies on models that support it')}
          checked={fast}
          toggle
          onPick={() => apply({ ...launch, fast: !fast }) && close()}
          onHover={() => setSub(null)}
        />
      )}
      {speeds.length > 0 && (
        <div role="group" aria-label={t('Speed')}>
          <hr />
          <p className="menu-note" aria-hidden="true">{t('Speed')}</p>
          <MenuItem label={t('Standard')} checked={!launch.speed} onPick={() => apply({ ...launch, speed: undefined }) && close()} onHover={() => setSub(null)} />
          {speeds.map((s) => (
            <MenuItem key={s.id} label={t(s.label)} detail={s.detail} checked={launch.speed === s.id}
              onPick={() => apply({ ...launch, speed: s.id }) && close()} onHover={() => setSub(null)} />
          ))}
        </div>
      )}
      <RestartNote session={session} running={props.running} />
    </MenuList>
  )
}
