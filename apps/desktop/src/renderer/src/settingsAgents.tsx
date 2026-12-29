// The Agents group of the settings: what all agents do (permissions, hooks, follow-ups, going on by
// themselves), the tools of a project, and each agent's own row (its command, accounts, environment).

import { type ClipboardEvent, useEffect, useState } from 'react'
import { hasLaunchOptions, allowsSkippingPermissions, compactsIdleClaude, continuesAfterRestart, continuesLimitedChats, suggestsPrompts, followUpsOf, FOLLOW_UP_CHOICES, keysForPlatform, setShellCommand, WINDOWS_SHELL_PRESETS, windowsShellCommand, setVendorCommand, agentShown, setAgentShown, setVendorSessionView, canStartAsChat, envFromDotenv, setVendorEnv, unusedEnvLines, updateSettings, vendorById, vendorProgram, setupLine, folderName, vendorCommand, VENDORS, allVendors, newCustomAgentId, validCustomAgents, type CustomAgent, type AppSettings, type AppState, type SessionView, type VendorId, ACCOUNTS_MAX, cleanAccount, cleanAccounts, hasAccounts, setVendorAccounts, isHere, offeredAccount, sameAccountFolder, vendorAbilities, vendorAccounts, type AccountVendor, type VendorAccount } from '@oyakata/core'
import { SignInNote, useAgentCheck, useAgentUpdate } from './agents'
import { CopyTextButton } from './chatMarkdown'
import type { ProjectTools } from '../../shared/api'
import { sentences, t } from './i18n'
import { CodexMcpServers } from './codexMcpServers'
import { McpServers } from './mcpServers'
import { InstructionFiles } from './instructionFilesList'
import { blurOnEnter, confirmsEntry, SettingRow, settingTarget, SwitchRow } from './settingRow'

type Update = (fn: (s: AppState) => AppState) => void

export const AGENT_VENDORS = VENDORS.filter((v) => hasLaunchOptions(v.id))

export function AgentsGroup(props: { state: AppState; settings: AppSettings | undefined; update: Update; onSignInAccount: SignInAccount }) {
  const followUps = followUpsOf(props.settings)
  return (
    <>
      <h2>{t('Agents')}</h2>
      <SwitchRow {...settingTarget('allow-skipping-permissions')} name={t('Permissions')} says={t('Allow agents to run without asking')}
        note={t('When off, the modes that never ask (Bypass permissions, Full access) are not offered, and a session started by another session cannot use them. Sessions already running in one keep their mode.')}
        checked={allowsSkippingPermissions(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { allowSkippingPermissions: on }))} />
      <SwitchRow {...settingTarget('agent-status-hooks')} name={t('Agent status hooks')}
        note={t('When off, status is estimated from terminal activity. Applies to Claude Code and Codex terminals started after the change.')}
        checked={props.settings?.agentStatusHooks !== false}
        onChange={(on) => props.update((s) => updateSettings(s, { agentStatusHooks: on }))} />
      <SettingRow {...settingTarget('follow-ups')} name={t('Messages sent while an agent works')} nameId="follow-ups-label"
        below={<p className="hint setting-note">{keysForPlatform(t("By default, messages join the running turn in Claude Code and Codex. With Per agent, Claude Code’s messages wait. One that waits can be edited or cancelled until the turn ends; Claude Code reads one sent into its turn after its current step. Ctrl+Enter does the other for that message. Other agents take one turn at a time, so theirs always wait, and Ctrl+Enter stops the turn to send."))}</p>}>
        <div className="segmented" role="radiogroup" aria-labelledby="follow-ups-label">
          {FOLLOW_UP_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === followUps}
              className={choice.id === followUps ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { followUps: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </SettingRow>
      <SwitchRow {...settingTarget('compact-idle-claude')} name={t('Compact idle Claude conversations')}
        note={t('A Claude Code conversation over 200,000 tokens that has waited nearly an hour is compacted before its cache expires, so the next turn does not read it all again.')}
        checked={compactsIdleClaude(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { compactIdleClaude: on }))} />
      <SwitchRow {...settingTarget('continue-limited-chats')} name={t('Continue chats when the usage limit resets')}
        note={t('When a usage limit stops a Claude Code or Codex chat, its agent is asked to carry on once the limit is lifted, one chat at a time. Chats already stopped when you turn this on are not included.')}
        checked={continuesLimitedChats(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { continueLimitedChats: on }))} />
      <SwitchRow {...settingTarget('continue-after-restart')} name={t('Continue interrupted work after a restart')}
        note={t('After Oyakata or the computer restarts, agents that were working, also in the background, are asked to carry on, one at a time. This counts toward your plan. When off, their sessions are marked unread instead.')}
        checked={continuesAfterRestart(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { continueAfterRestart: on }))} />
      <SwitchRow {...settingTarget('claude-prompt-suggestions')} name={t('Suggest the next message in Claude Code chats')}
        note={t('Claude Code predicts what you may send next and shows it faintly in the empty message box; Tab or → puts it in the box. It asks for a short extra request after each reply, which counts toward your plan. Applies when a chat starts.')}
        checked={suggestsPrompts(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { claudePromptSuggestions: on }))} />
      <p className="hint agent-commands">
        {t('The command each agent starts with, as you would type it in a terminal, with any arguments (such as --model). Leave it empty for the default.')}
      </p>
      <ul className="agent-rows">
        {AGENT_VENDORS.map((v) => (
          <AgentRow key={v.id} vendor={v.id} settings={props.settings} update={props.update} onSignInAccount={props.onSignInAccount} />
        ))}
        <ShellRow settings={props.settings} update={props.update} />
      </ul>
      <OtherAgentRows settings={props.settings} update={props.update} />
      <ProjectToolsSettings state={props.state} />
    </>
  )
}

function ProjectToolsSettings({ state }: { state: AppState }) {
  const folders = [...new Set(state.sessions.filter((session) => !session.draft).map((session) => session.cwd).filter(Boolean))]
  const [picked, setPicked] = useState('')
  const [result, setResult] = useState<{ folder: string; tools: ProjectTools | null }>()
  const [busy, setBusy] = useState(false)
  const folder = folders.includes(picked) ? picked : folders[0] ?? ''
  const tools = result?.folder === folder ? result.tools : undefined
  /** The account whose servers are shown, for an agent with more than one: at first the one a new session in the folder would have. */
  const [pickedAccounts, setPickedAccounts] = useState<{ folder: string; of: Partial<Record<VendorId, string>> }>()
  const accountOf = (vendor: VendorId) => {
    const accounts = isHere(folder) ? vendorAccounts(state.settings, vendor) : []
    if (!accounts.length) return undefined
    const own = pickedAccounts?.folder === folder ? pickedAccounts.of[vendor] : undefined
    const account = own === undefined ? offeredAccount(state, vendor, folder) : accounts.find((a) => a.folder === own)
    const pick = (to: string) => setPickedAccounts({ folder, of: { ...(pickedAccounts?.folder === folder ? pickedAccounts.of : {}), [vendor]: to } })
    return {
      shown: { name: account?.name ?? t('Default account'), folder: account?.folder },
      row: (
        <SettingRow name={t('Account')} htmlFor={`mcp-account-${vendor}`}>
          <select id={`mcp-account-${vendor}`} value={account?.folder ?? ''} title={account?.folder} onChange={(e) => pick(e.currentTarget.value)}>
            <option value="">{t('Default account')}</option>
            {accounts.map((a) => <option key={a.folder} value={a.folder} title={a.folder}>{a.name}</option>)}
          </select>
        </SettingRow>
      ),
    }
  }
  const claudeAccount = accountOf('claude')
  const codexAccount = accountOf('codex')
  const read = async () => {
    setBusy(true)
    setResult({ folder, tools: await window.oyakata.projectTools(folder).catch(() => null) })
    setBusy(false)
  }
  return (
    <section className="project-tools" aria-label={t('Project tools')}>
      <h3 className="setting-group" {...settingTarget('project-tools')}>{t('Project tools')}</h3>
      {folder ? <>
        <SettingRow name={t('Session folder')} htmlFor="project-tools-folder">
          <div className="update-row">
            <select id="project-tools-folder" value={folder} disabled={busy} title={folder} onChange={(e) => setPicked(e.currentTarget.value)}>
              {folders.map((path) => <option key={path} value={path} title={path}>{folderName(path)}</option>)}
            </select>
            <button type="button" className="mini" disabled={busy} onClick={() => void read()}>{t('Show project tools')}</button>
          </div>
        </SettingRow>
        {tools === null && <p className="hint" role="status">{t('Project tools could not be read.')}</p>}
        {tools && <>
          <h4>{t('MCP servers: {agent}', { agent: 'Claude Code' })}</h4>
          {claudeAccount?.row}
          <McpServers folder={folder} declared={tools.servers} account={claudeAccount?.shown} />
          <h4>{t('MCP servers: {agent}', { agent: 'Codex' })}</h4>
          {codexAccount?.row}
          <CodexMcpServers state={state} folder={folder} account={codexAccount?.shown} />
          <h4>{t('Skills')}</h4>
          {tools.skills.length ? <ul>{tools.skills.map(({ name, source }) => <li key={`${source}/${name}`}>{name} · <code>{source}</code></li>)}</ul>
            : <p className="hint">{t('No project skills found.')}</p>}
          <h4>{t('Plugins')}</h4>
          {tools.plugins.length ? <ul>{tools.plugins.map(({ name, enabled }) => <li key={name}>{name} · {t(enabled ? 'Enabled in project' : 'Disabled in project')}</li>)}</ul>
            : <p className="hint">{t('No project plugins found.')}</p>}
        </>}
        {tools !== undefined && <InstructionFiles state={state} folder={folder} />}
      </> : <p className="hint">{t('Open a session in a folder to see its project tools.')}</p>}
    </section>
  )
}

/**
 * The other well-known agents, folded away: the command each starts with (a program installed
 * elsewhere, or arguments to add), and whether it is found here, looked for all at once.
 */
function OtherAgentRows(props: { settings: AppSettings | undefined; update: Update }) {
  const extras = allVendors().filter((v) => v.extra)
  const custom = props.settings?.customAgents ?? []
  const commands = extras.map((v) => vendorCommand(props.settings, v.id))
  const key = commands.join('\n')
  const [found, setFound] = useState<readonly string[] | null>(null)
  const look = (force: boolean) => {
    setFound(null)
    void window.oyakata.findAgents(key.split('\n'), force).then(setFound)
  }
  useEffect(() => look(false), [key])
  return (
    <details className="other-agents">
      <summary data-setting="other-agents">{t('Other agents')}</summary>
      <p className="hint">{t('Agents with a chat view open in it; the rest run in a terminal. Once found, they appear on the New session page.')}</p>
      <ul className="agent-rows">
        {extras.map((v, i) => (
          <ExtraAgentRow
            onRemove={custom.some((a) => a.id === v.id) ? () => props.update((s) => updateSettings(s, { customAgents: custom.filter((a) => a.id !== v.id) })) : undefined}
            key={v.id} vendor={v.id} settings={props.settings} update={props.update} found={found === null ? null : found.includes(commands[i]!.trim().split(/\s+/)[0] ?? '')} />
        ))}
      </ul>
      <AddAgentForm custom={custom} update={props.update} />
      <button className="mini" onClick={() => look(true)} disabled={found === null}>
        {t('Check again')}
      </button>
    </details>
  )
}

/** The environment variables an agent starts with, folded away until some are set. */
function EnvField(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const saved = props.settings?.agentEnv?.[props.vendor] ?? ''
  const [draft, setDraft] = useState(saved)
  // Said once a text is done with, not at each key: half a line is not a wrong one.
  const [checked, setChecked] = useState<string | null>(saved)
  const [leftOut, setLeftOut] = useState<string[]>([])
  const unused = checked === null ? null : unusedEnvLines(checked)
  const numbers = (lines: number[]) => lines.join(', ')
  const notes = [
    leftOut.length > 0 && t('Left out, as a value must be on one line with no spaces at its ends: {names}', { names: leftOut.join(', ') }),
    !!unused?.notPairs.length && t('Not used, as not a usable NAME=value: line {lines}', { lines: numbers(unused.notPairs) }),
    !!unused?.ownNames.length && t('Not used, as names that start with OYAKATA_ are for the app: line {lines}', { lines: numbers(unused.ownNames) }),
    !!unused?.longValues.length && t('Not used, as the value is longer than 4,096 characters: line {lines}', { lines: numbers(unused.longValues) }),
    unused?.pastEnd !== undefined && t('Not used from line {line} on: at most 64 lines and 8,192 characters are kept.', { line: unused.pastEnd }),
  ].filter((note) => typeof note === 'string')
  /** Lines of a .env file, pasted where a line starts, go in as the lines this box takes. */
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const box = e.currentTarget
    const before = box.value.slice(0, box.selectionStart)
    const pasted = e.clipboardData.getData('text/plain')
    if (!pasted || (before && !before.endsWith('\n'))) return
    const read = envFromDotenv(pasted)
    if (read.text === pasted && !read.leftOut.length) return
    e.preventDefault()
    // As typed, so that undo takes it back.
    if (read.text) document.execCommand('insertText', false, read.text)
    setLeftOut(read.leftOut)
  }
  return (
    <details className="agent-env" open={saved !== '' || undefined}>
      <summary>{t('Environment variables')}</summary>
      <textarea
        value={draft}
        rows={2}
        placeholder="NAME=value"
        spellCheck={false}
        aria-label={t('Environment variables for {agent}', { agent: vendorProgram(props.vendor) })}
        onChange={(e) => { setDraft(e.target.value); setChecked(null); setLeftOut([]) }}
        onPaste={paste}
        onBlur={() => { setChecked(draft); props.update((s) => setVendorEnv(s, props.vendor, draft)) }}
      />
      <div role="status">{notes.map((note) => <p key={note} className="hint warn">{note}</p>)}</div>
      <p className="hint">{t('One NAME=value a line, or paste a .env file. New sessions start with them. They are saved as plain text: keep secrets such as API keys out.')}</p>
    </details>
  )
}

/**
 * The agent's accounts beside its usual one, each a folder where its CLI keeps the sign-in,
 * settings and conversations. The app only names the folder: the person signs in with the CLI.
 */
/** Opens the sign-in of an account added here: the person goes on from the New session page. */
type SignInAccount = (vendor: VendorId, account: VendorAccount) => void

function AccountRows(props: { vendor: AccountVendor; settings: AppSettings | undefined; update: Update; onSignIn: SignInAccount }) {
  const { vendor } = props
  const accounts = vendorAccounts(props.settings, vendor)
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('')
  const save = (list: readonly VendorAccount[]) => props.update((s) => setVendorAccounts(s, vendor, list))
  const usual = `~/${vendorAbilities(vendor)?.home.dir.join('/')}`
  const add = async () => {
    const path = folder.trim()
    const inHome = window.oyakata.platform === 'win32' ? path.slice(1).replace(/\//g, '\\') : path.slice(1)
    const full = /^~[\\/]/.test(path) ? `${await window.oyakata.homeFolder()}${inHome}` : path
    const account = cleanAccount({ name, folder: full })
    // The usual account's own folder is not another account.
    const usualFolder = `${await window.oyakata.homeFolder()}/${vendorAbilities(vendor)?.home.dir.join('/')}`
    if (!account || sameAccountFolder(account.folder, usualFolder) || cleanAccounts([...accounts, account]).length === accounts.length) return setRefused(true)
    save([...accounts, account])
    setName('')
    setFolder('')
  }
  const [refused, setRefused] = useState(false)
  useEffect(() => setRefused(false), [name, folder])
  return (
    <details className="agent-env agent-accounts" open={accounts.length > 0 || undefined}>
      <summary>{t('Accounts')}</summary>
      {accounts.length > 0 && (
        <ul>
          {accounts.map((a) => (
            <AccountRow key={a.folder} vendor={vendor} account={a} settings={props.settings} onRemove={() => save(accounts.filter((x) => x !== a))} onSignIn={() => props.onSignIn(vendor, a)} />
          ))}
        </ul>
      )}
      {accounts.length < ACCOUNTS_MAX && (
        <div className="agent-add">
          <input value={name} placeholder={t('Name')} aria-label={t('Account name')} spellCheck={false} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <input
            value={folder}
            placeholder={`${usual}-work`}
            aria-label={t('Account folder')}
            spellCheck={false}
            onChange={(e) => setFolder(e.target.value)}
            onKeyDown={(e) => confirmsEntry(e) && void add()}
          />
          <button type="button" className="mini" onClick={() => void add()} disabled={!name.trim() || !folder.trim()}>
            {t('Add account')}
          </button>
        </div>
      )}
      {refused && <p className="hint" role="alert">{t('Use a name and a full folder path that no other account here has.')}</p>}
      <p className="hint">{t('Each account has a folder of its own for its sign-in, settings and conversations. Choose one on the New session page, and sign in there with {agent} itself.', { agent: vendorProgram(vendor) })}</p>
    </details>
  )
}

function AccountRow(props: { vendor: VendorId; account: VendorAccount; settings: AppSettings | undefined; onRemove: () => void; onSignIn: () => void }) {
  const { vendor, account } = props
  const { check } = useAgentCheck(vendor, vendorCommand(props.settings, vendor), undefined, true, account.folder)
  const signedIn = check?.installed === false ? undefined : check?.signIn
  return (
    <li>
      <span>{account.name}</span> <code title={account.folder}>{account.folder}</code>
      {signedIn === 'signed-in' && <span className="hint">{t('Signed in')}</span>}
      {signedIn === 'signed-out' && <span className="hint">{t('Not signed in')}</span>}
      {signedIn === 'signed-out' && (
        <button type="button" className="mini" aria-label={`${t('Sign in')}: ${account.name}`} title={t('Opens a terminal with the command typed. You press Enter.')} onClick={props.onSignIn}>
          {t('Sign in')}
        </button>
      )}
      <button type="button" className="mini" aria-label={t('Remove {name}', { name: account.name })} title={t('Its folder and conversations stay. Sessions started with it keep it.')} onClick={props.onRemove}>
        {t('Remove')}
      </button>
    </li>
  )
}

/** Whether the agent is in the new session list: one found here and not used can be left out. */
function ShownInList(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  return (
    <label className="agent-shown">
      <input type="checkbox" checked={agentShown(props.settings, props.vendor)} onChange={(e) => { const { checked } = e.target; props.update((s) => setAgentShown(s, props.vendor, checked)) }} />
      {t('Show on the New session page')}
    </label>
  )
}

/** Whether this agent's new sessions open as a chat or in a terminal, or go by the setting for all. */
function AgentSessionView(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  if (!canStartAsChat(props.vendor)) return null
  return (
    <label className="agent-view">
      {t('Start sessions in')}
      <select value={props.settings?.sessionViews?.[props.vendor] ?? ''}
        onChange={(e) => {
          const view = (e.currentTarget.value || undefined) as SessionView | undefined
          props.update((s) => setVendorSessionView(s, props.vendor, view))
        }}>
        <option value="">{t('Use global setting')}</option>
        <option value="chat">{t('Chat')}</option>
        <option value="terminal">{t('Terminal')}</option>
      </select>
    </label>
  )
}

/** The command an agent starts with: kept as it is typed, saved when the field is left. */
function AgentCommandField(props: { vendor: VendorId; value: string; onChange: (value: string) => void; onSave: () => void }) {
  return (
    <input
      id={`agent-command-${props.vendor}`}
      className="agent-command"
      value={props.value}
      placeholder={vendorById(props.vendor).command}
      spellCheck={false}
      onChange={(e) => props.onChange(e.target.value)}
      onBlur={props.onSave}
      onKeyDown={blurOnEnter}
    />
  )
}

function ExtraAgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update; found: boolean | null; onRemove?: () => void }) {
  const { vendor } = props
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <SettingRow name={vendorProgram(vendor)} htmlFor={`agent-command-${vendor}`}
        state={<p className="agent-note">{props.found === null ? t('Checking…') : props.found ? t('Found') : t('Not installed')}</p>}
        below={<>
          {props.found && <ShownInList vendor={vendor} settings={props.settings} update={props.update} />}
          {props.found && <AgentSessionView vendor={vendor} settings={props.settings} update={props.update} />}
          {props.onRemove && <ChatCommandField vendor={vendor} settings={props.settings} update={props.update} />}
          <EnvField vendor={vendor} settings={props.settings} update={props.update} />
        </>}>
        <div className="update-row">
          <AgentCommandField vendor={vendor} value={draft} onChange={setDraft} onSave={save} />
          {props.onRemove && <button className="mini" onClick={props.onRemove}>{t('Remove')}</button>}
        </div>
      </SettingRow>
    </li>
  )
}

/**
 * An agent of the person's own that also speaks the Agent Client Protocol: the command line that
 * starts it so (`mytool acp`), which lets it open as a chat. In beta: the app shows only what
 * the agent says of itself.
 */
function ChatCommandField(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const custom = props.settings?.customAgents ?? []
  const own = custom.find((a) => a.id === props.vendor)
  const [draft, setDraft] = useState(own?.acp ?? '')
  useEffect(() => setDraft(own?.acp ?? ''), [own?.acp])
  if (!own) return null
  const save = () => {
    const acp = draft.trim()
    if (acp === (own.acp ?? '')) return
    props.update((s) => updateSettings(s, { customAgents: custom.map((a) => {
      if (a.id !== own.id) return a
      const { acp: _old, ...rest } = a
      return acp ? { ...rest, acp } : rest
    }) }))
  }
  const id = `agent-acp-${props.vendor}`
  return (
    <div className="agent-acp">
      <label htmlFor={id}>{t('Chat command (ACP, beta)')}</label>
      <input id={id} value={draft} placeholder={t('For example mytool acp')} spellCheck={false} maxLength={512}
        onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => confirmsEntry(e) && save()} />
      <p className="hint">{t('For an agent that speaks the Agent Client Protocol: it can then open as a chat. Sign in to it in a terminal first.')}</p>
    </div>
  )
}

/** Adds a program of the person's own as an agent: a name and the command it starts with. */
function AddAgentForm(props: { custom: CustomAgent[]; update: Update }) {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const entry: CustomAgent = { id: newCustomAgentId(name, props.custom.map((a) => a.id)), label: name, command }
  const ok = validCustomAgents([entry]) !== undefined && props.custom.length < 12
  const add = () => {
    if (!ok) return
    props.update((s) => updateSettings(s, { customAgents: [...props.custom, entry] }))
    setName('')
    setCommand('')
  }
  return (
    <div className="agent-add" {...settingTarget('agent-add')}>
      <input value={name} placeholder={t('Name')} aria-label={t('Name')} spellCheck={false} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <input
        value={command}
        placeholder={t('Command, for example mytool --flag')}
        aria-label={t('Command')}
        spellCheck={false}
        onChange={(e) => setCommand(e.target.value)}
        onKeyDown={(e) => confirmsEntry(e) && add()}
      />
      <button className="mini" onClick={add} disabled={!ok}>
        {t('Add your own')}
      </button>
    </div>
  )
}

/**
 * The shell Shell sessions start, with its arguments. Agents keep starting in the default
 * shell, whose syntax their commands are written for.
 */
function ShellRow(props: { settings: AppSettings | undefined; update: Update }) {
  const [draft, setDraft] = useState(props.settings?.shell ?? '')
  const [wsl, setWsl] = useState(false)
  const [gitBash, setGitBash] = useState<string | null>(null)
  const windows = window.oyakata.platform === 'win32'
  useEffect(() => {
    if (!windows) return
    let live = true
    void window.oyakata.findGitBash().then((found) => {
      if (live) setGitBash(found)
    })
    void window.oyakata.hasWindowsWslShell().then((available) => {
      if (live) setWsl(available)
    })
    return () => { live = false }
  }, [windows])
  const presets = [
    { command: '', label: 'System default' },
    ...WINDOWS_SHELL_PRESETS.filter((preset) => (wsl || preset.id !== 'wsl') && (gitBash || preset.id !== 'git-bash'))
      .map((preset) => ({ command: windowsShellCommand(preset, gitBash), label: preset.label })),
  ]
  const isPreset = presets.some((preset) => preset.command === draft)
  const save = (command: string) => props.update((s) => setShellCommand(s, command))
  return (
    <li className="agent-row shell-row" {...settingTarget('agent-shell')}>
      {windows && (
        <SettingRow name={t('Shell preset')} htmlFor="shell-preset">
          <select
            id="shell-preset"
            value={isPreset ? draft : 'custom'}
            onChange={(e) => {
              const command = e.currentTarget.value
              setDraft(command)
              save(command)
            }}
          >
            {presets.map(({ command, label }) => <option key={command} value={command}>{t(label)}</option>)}
            {!isPreset && <option value="custom" disabled>{t('Custom command')}</option>}
          </select>
        </SettingRow>
      )}
      <SettingRow name={t(vendorById('shell').label)} htmlFor="shell-command"
        note={t('The shell that Shell sessions run, with its arguments. Put a path with spaces in quotes. New Shell sessions use it; agents start in the default shell.')}>
        <input
          id="shell-command"
          className="agent-command"
          value={draft}
          placeholder={windows ? 'powershell.exe -NoLogo' : '$SHELL -l'}
          spellCheck={false}
          aria-label={t('Shell and its arguments')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => save(draft)}
          onKeyDown={blurOnEnter}
        />
      </SettingRow>
    </li>
  )
}

function AgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update; onSignInAccount: SignInAccount }) {
  const { vendor } = props
  const command = vendorCommand(props.settings, vendor)
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const { check, recheck } = useAgentCheck(vendor, command, undefined, true)
  const newer = useAgentUpdate(vendor, command, check?.installed)
  const updateLine = newer ? setupLine(vendor, newer.step, window.oyakata.platform, command) : null
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <SettingRow name={vendorProgram(vendor)} htmlFor={`agent-command-${vendor}`}
        state={<SignInNote vendor={vendor} command={command} check={check} />}
        below={<>
          {newer && updateLine && (
            <p className="hint agent-update" role="note">
              {sentences(t('{agent} {version} is available.', { agent: vendorProgram(vendor), version: newer.version }), t('Type this in a terminal:'))} <code>{updateLine}</code>{' '}
              <CopyTextButton label="Copy command" read={() => updateLine} />
            </p>
          )}
          <ShownInList vendor={vendor} settings={props.settings} update={props.update} />
          <AgentSessionView vendor={vendor} settings={props.settings} update={props.update} />
          {hasAccounts(vendor) && <AccountRows vendor={vendor} settings={props.settings} update={props.update} onSignIn={props.onSignInAccount} />}
          <EnvField vendor={vendor} settings={props.settings} update={props.update} />
        </>}>
        <div className="update-row">
          <AgentCommandField vendor={vendor} value={draft} onChange={setDraft} onSave={save} />
          <button className="mini" onClick={recheck} disabled={!check}>{t('Check again')}</button>
        </div>
      </SettingRow>
    </li>
  )
}
