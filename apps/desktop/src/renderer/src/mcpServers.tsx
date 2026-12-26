import { useState } from 'react'
import type { McpScope, McpServerState, McpTransport } from '@oyakata/core'
import type { McpResult, McpServerInfo } from '../../shared/api'
import { t } from './i18n'
import { SettingRow } from './settingRow'

const STATE_WORDS: Record<McpServerState, string> = {
  connected: 'Connected',
  'needs-auth': 'Sign-in needed',
  failed: 'Failed to connect',
  pending: 'Waiting for approval',
  'not-checked': 'Not checked',
  disabled: 'Off',
  'not-configured': 'Not set up',
  unknown: 'Unknown',
}

export interface McpAccount { name: string; folder?: string }

/** Splits on spaces, keeping what is inside quotes together. */
export function words(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '')
}

function envOf(text: string): Record<string, string> | null {
  const env: Record<string, string> = {}
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const eq = line.indexOf('=')
    if (eq <= 0) return null
    env[line.slice(0, eq).trim()] = line.slice(eq + 1)
  }
  return env
}

/**
 * Claude Code's MCP servers for one folder: how each one stands, and adding, removing, signing in
 * and turning off. Every change goes through the CLI's own `claude mcp` commands; checking starts
 * each server, so it runs when asked, not on its own. `account`: the one they are of, once there is
 * more than one (`folder`: none for the usual one).
 */
export function McpServers({ folder, declared, account }: { folder: string; declared: string[]; account?: McpAccount }) {
  const [servers, setServers] = useState<McpServerInfo[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [added, setAdded] = useState(false)
  const [form, setForm] = useState({ name: '', scope: 'local' as McpScope, transport: 'stdio' as McpTransport, target: '', args: '', env: '' })
  const [shownFor, setShownFor] = useState(folder)
  if (shownFor !== folder) {
    setShownFor(folder)
    setServers(null)
    setAdded(false)
    setMessage('')
  }
  const refresh = async () => {
    const result = await window.oyakata.mcpList(folder, account?.folder).catch((): { ok: false; error: string } => ({ ok: false, error: '' }))
    if (result.ok) setServers(result.servers)
    else setMessage(t(result.error || 'The servers could not be checked.'))
  }
  const run = async (key: string, act: () => Promise<McpResult>, again = true) => {
    setBusy(key)
    setAdded(false)
    setMessage('')
    const result = await act().catch((): McpResult => ({ ok: false, error: '' }))
    if (!result.ok) setMessage(t(result.error || 'The change could not be made.'))
    if (again) await refresh()
    setBusy(null)
  }
  const submit = () => {
    const env = envOf(form.env)
    if (!env) return setMessage(t('Write each variable as NAME=value on its own line.'))
    void run('add', async () => {
      const result = await window.oyakata.mcpAdd(folder, { name: form.name.trim(), scope: form.scope, transport: form.transport, target: form.target.trim(), args: form.transport === 'stdio' ? words(form.args) : undefined, env }, account?.folder)
      if (result.ok) {
        setForm({ ...form, name: '', target: '', args: '', env: '' })
        setAdded(true)
      }
      return result
    })
  }
  return (
    <div className="mcp-servers">
      <p>
        <button type="button" className="mini" disabled={busy !== null} onClick={() => void run('check', async () => ({ ok: true }))}>
          {busy === 'check' ? t('Checking…') : t('Check servers')}
        </button>
      </p>
      {message && <p className="hint mcp-problem" role="alert">{message}</p>}
      {servers === null
        ? declared.length ? <ul>{declared.map((name) => <li key={name}>{name}</li>)}</ul> : <p className="hint">{t('No servers found in .mcp.json.')}</p>
        : servers.length === 0 ? <p className="hint">{t('No MCP servers are set up.')}</p>
        : <ul className="mcp-rows">
          {servers.map((server) => {
            const state: McpServerState = server.off ? 'disabled' : server.state
            return (
              <li key={server.name} data-state={state}>
                <span className="mcp-name">{server.name}</span>
                <span className={`mcp-state ${state}`}>{t(STATE_WORDS[state])}</span>
                <span className="hint mcp-target" title={server.detail}>{server.target}</span>
                <span className="mcp-actions">
                  {server.state === 'needs-auth' && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpLogin(folder, server.name, account?.folder))}>
                      {busy === server.name ? t('Waiting for sign-in…') : t('Sign in')}
                    </button>
                  )}
                  {server.state === 'connected' && server.target.startsWith('http') && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpLogout(folder, server.name, account?.folder))}>{t('Sign out')}</button>
                  )}
                  {server.project && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpSwitch(folder, server.name, server.off))}>
                      {server.off ? t('Turn on') : t('Turn off')}
                    </button>
                  )}
                  {!server.name.includes(':') && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => {
                      if (confirm(t('Remove the MCP server "{name}" from Claude Code? This cannot be undone.', { name: server.name }))) void run(server.name, () => window.oyakata.mcpRemove(folder, server.name, undefined, account?.folder))
                    }}>{t('Remove')}</button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>}
      <details className="mcp-add">
        <summary>{t('Add a server')}</summary>
        <SettingRow name={t('Name')} htmlFor="mcp-name">
          <input id="mcp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
        </SettingRow>
        <SettingRow name={t('Kind')} htmlFor="mcp-kind">
          <select id="mcp-kind" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.currentTarget.value as McpTransport })}>
            <option value="stdio">{t('A program on this computer')}</option>
            <option value="http">{t('A web address (HTTP)')}</option>
            <option value="sse">{t('A web address (SSE)')}</option>
          </select>
        </SettingRow>
        <SettingRow name={form.transport === 'stdio' ? t('Command') : t('Address')} htmlFor="mcp-target">
          <input id="mcp-target" value={form.target} placeholder={form.transport === 'stdio' ? 'npx' : 'https://example.com/mcp'} onChange={(e) => setForm({ ...form, target: e.currentTarget.value })} />
        </SettingRow>
        {form.transport === 'stdio' && <>
          <SettingRow name={t('Arguments')} htmlFor="mcp-args">
            <input id="mcp-args" value={form.args} placeholder="-y some-server" onChange={(e) => setForm({ ...form, args: e.currentTarget.value })} />
          </SettingRow>
          <SettingRow name={t('Variables')} htmlFor="mcp-env">
            <textarea id="mcp-env" rows={2} value={form.env} placeholder="API_KEY=…" onChange={(e) => setForm({ ...form, env: e.currentTarget.value })} />
          </SettingRow>
        </>}
        <SettingRow name={t('Available to')} htmlFor="mcp-scope">
          <select id="mcp-scope" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.currentTarget.value as McpScope })}>
            <option value="local">{t('Only me, in this folder')}</option>
            <option value="project">{t('Everyone on this project (.mcp.json)')}</option>
            <option value="user">{t('Me, in every folder')}</option>
          </select>
        </SettingRow>
        {account && form.scope !== 'project' && <p className="hint">{t('Added to this account only: {name}', { name: account.name })}</p>}
        <p><button type="button" className="mini" disabled={busy !== null || !form.name.trim() || !form.target.trim()} onClick={submit}>{t('Add server')}</button></p>
        {added && <p className="hint" role="status">{t('Added. Use it in a new chat: one that is open keeps the servers it started with.')}</p>}
      </details>
    </div>
  )
}
