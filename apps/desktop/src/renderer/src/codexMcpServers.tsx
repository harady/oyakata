import { useState } from 'react'
import { isVariableName, type AppState, type CodexMcpAdd, type CodexMcpServer } from '@oyakata/core'
import type { CodexMcpChange } from '../../shared/api'
import { openFile } from './files'
import { t } from './i18n'
import { originIn } from './instructionFilesList'
import { type McpAccount, words } from './mcpServers'
import { SettingRow } from './settingRow'

const EMPTY = { name: '', transport: 'stdio' as CodexMcpAdd['transport'], target: '', args: '', variables: '' }

/**
 * Codex's MCP servers: those of the person's own settings can be added, turned off, removed and signed in
 * to; a project's are shown, with their file to open. Codex itself makes each change (see main/codexMcp.ts).
 * `account`: the one they are of, once there is more than one.
 */
export function CodexMcpServers({ state, folder, account }: { state: AppState; folder: string; account?: McpAccount }) {
  const [servers, setServers] = useState<CodexMcpServer[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  /** What became of adding one is said beside its button, which the list can push out of sight of the top. */
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [shownFor, setShownFor] = useState(folder)
  if (shownFor !== folder) {
    setShownFor(folder)
    setServers(null)
    setMessage('')
  }
  const list = async () => {
    const result = await window.oyakata.codexMcpList(folder, account?.folder).catch(() => ({ ok: false as const, error: '' }))
    if (result.ok) setServers(result.servers)
    else setMessage(t(result.error || 'The servers could not be checked.'))
  }
  const refresh = async () => {
    setBusy('list')
    setAdding(false)
    setMessage('')
    await list()
    setBusy(null)
  }
  const change = async (key: string, what: CodexMcpChange): Promise<boolean> => {
    setBusy(key)
    setAdding(key === 'add')
    setMessage('')
    const result = await window.oyakata.codexMcpChange(folder, what, account?.folder).catch(() => ({ ok: false as const, error: '' }))
    if (result.ok) await list()
    else {
      // Codex may have made it all the same, and only its answer been late.
      if (servers) await list()
      setMessage(t(result.error || 'The change could not be made.'))
    }
    setBusy(null)
    return result.ok
  }
  const add = async () => {
    setAdding(true)
    const names = form.variables.split(/[\s,]+/).filter(Boolean)
    if (!names.every(isVariableName) || (form.transport === 'http' && names.length > 1)) return setMessage(t('Write only the names of the variables, not their values.'))
    const name = form.name.trim()
    const target = form.target.trim()
    const server: CodexMcpAdd = form.transport === 'http'
      ? { transport: 'http', name, url: target, tokenVariable: names[0] }
      : { transport: 'stdio', name, command: target, args: words(form.args), variables: names }
    if (await change('add', { kind: 'add', server })) setForm({ ...EMPTY, transport: form.transport })
  }
  const stdio = form.transport === 'stdio'
  return (
    <div className="mcp-servers codex-mcp">
      <p className="hint">{t('What you change here holds for Codex in every folder, from the next session you start or resume. Codex itself writes it to its settings (config.toml).')}</p>
      <p>
        <button type="button" className="mini" disabled={busy !== null} onClick={() => void refresh()}>
          {busy === 'list' ? t('Checking…') : servers ? t('Refresh the list') : t('Show servers')}
        </button>
      </p>
      {message && !adding && <p className="hint mcp-problem" role="alert">{message}</p>}
      {servers && (servers.length === 0 ? <p className="hint">{t('No MCP servers are set up.')}</p> : (
        <ul className="mcp-rows">
          {servers.map((server) => {
            const { name, file } = server
            const needsSignIn = server.on && server.signedIn === false
            return (
              <li key={name}>
                <span>
                  <span className="mcp-name">{name}</span>
                  {server.from !== 'other' && <span className="mcp-from">{server.from === 'user' ? t('Every folder') : t('This project (.codex/config.toml)')}</span>}
                </span>
                <span className={`mcp-state ${needsSignIn ? 'needs-auth' : ''}`}>{needsSignIn ? t('Sign-in needed') : server.on ? t('On') : t('Off')}</span>
                <span className="hint mcp-target">{server.target}</span>
                <span className="mcp-actions">
                  {needsSignIn && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void change(name, { kind: 'login', name })}>
                      {busy === name ? t('Waiting for sign-in…') : t('Sign in')}
                    </button>
                  )}
                  {server.on && server.signedIn && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void change(name, { kind: 'logout', name })}>{t('Sign out')}</button>
                  )}
                  {server.from === 'user' && <>
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void change(`${name} on`, { kind: 'switch', name, on: !server.on })}>
                      {server.on ? t('Turn off') : t('Turn on')}
                    </button>
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => {
                      if (confirm(t('Remove the MCP server "{name}" from Codex, in every folder? This cannot be undone. To keep it for later, turn it off instead.', { name }))) void change(`${name} gone`, { kind: 'remove', name })
                    }}>{t('Remove')}</button>
                  </>}
                  {file && <button type="button" className="mini" onClick={() => { setAdding(false); void openFile(file, folder, originIn(state, folder)).then(setMessage) }}>{t('Open file')}</button>}
                </span>
              </li>
            )
          })}
        </ul>
      ))}
      <details className="mcp-add">
        <summary>{t('Add a server')}</summary>
        <SettingRow name={t('Name')} htmlFor="codex-mcp-name">
          <input id="codex-mcp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
        </SettingRow>
        <SettingRow name={t('Kind')} htmlFor="codex-mcp-kind">
          <select id="codex-mcp-kind" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.currentTarget.value as CodexMcpAdd['transport'], variables: '' })}>
            <option value="stdio">{t('A program on this computer')}</option>
            <option value="http">{t('A web address (HTTP)')}</option>
          </select>
        </SettingRow>
        <SettingRow name={stdio ? t('Command') : t('Address')} htmlFor="codex-mcp-target">
          <input id="codex-mcp-target" value={form.target} placeholder={stdio ? 'npx' : 'https://example.com/mcp'} onChange={(e) => setForm({ ...form, target: e.currentTarget.value })} />
        </SettingRow>
        {stdio && (
          <SettingRow name={t('Arguments')} htmlFor="codex-mcp-args">
            <input id="codex-mcp-args" value={form.args} placeholder="-y some-server" onChange={(e) => setForm({ ...form, args: e.currentTarget.value })} />
          </SettingRow>
        )}
        <SettingRow name={stdio ? t('Names of variables to pass on') : t('Name of the variable with the token')} htmlFor="codex-mcp-variables"
          note={stdio ? t('Only the names, with spaces between. Codex reads their values from the environment when it runs.')
            : t('Only the name. Leave it empty for a server you sign in to, or one that needs neither.')}>
          <input id="codex-mcp-variables" value={form.variables} placeholder="API_KEY" onChange={(e) => setForm({ ...form, variables: e.currentTarget.value })} />
        </SettingRow>
        <p className="hint">{t('Codex gets this server in every folder.')}</p>
        {account && <p className="hint">{t('Added to this account only: {name}', { name: account.name })}</p>}
        {message && adding && <p className="hint mcp-problem" role="alert">{message}</p>}
        <p><button type="button" className="mini" disabled={busy !== null || !form.name.trim() || !form.target.trim()} onClick={() => void add()}>{t('Add server')}</button></p>
      </details>
    </div>
  )
}
