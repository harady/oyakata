import { useState } from 'react'
import type { McpScope, McpServerState, McpTransport } from '@oyakata/core'
import type { McpResult, McpServerInfo } from '../../shared/api'
import { t } from './i18n'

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

/** Splits on spaces, keeping what is inside quotes together. */
function words(text: string): string[] {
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
 * each server, so it runs when asked, not on its own.
 */
export function McpServers({ folder, declared }: { folder: string; declared: string[] }) {
  const [servers, setServers] = useState<McpServerInfo[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [form, setForm] = useState({ name: '', scope: 'local' as McpScope, transport: 'stdio' as McpTransport, target: '', args: '', env: '' })
  const [shownFor, setShownFor] = useState(folder)
  if (shownFor !== folder) {
    setShownFor(folder)
    setServers(null)
    setMessage('')
  }
  const refresh = async () => {
    const result = await window.oyakata.mcpList(folder).catch((): { ok: false; error: string } => ({ ok: false, error: '' }))
    if (result.ok) setServers(result.servers)
    else setMessage(result.error || t('The servers could not be checked.'))
  }
  const run = async (key: string, act: () => Promise<McpResult>, again = true) => {
    setBusy(key)
    setMessage('')
    const result = await act().catch((): McpResult => ({ ok: false, error: '' }))
    if (!result.ok) setMessage(result.error || t('The change could not be made.'))
    if (again) await refresh()
    setBusy(null)
  }
  const submit = () => {
    const env = envOf(form.env)
    if (!env) return setMessage(t('Write each variable as NAME=value on its own line.'))
    void run('add', async () => {
      const result = await window.oyakata.mcpAdd(folder, { name: form.name.trim(), scope: form.scope, transport: form.transport, target: form.target.trim(), args: form.transport === 'stdio' ? words(form.args) : undefined, env })
      if (result.ok) setForm({ ...form, name: '', target: '', args: '', env: '' })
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
      {message && <p className="hint" role="status">{message}</p>}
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
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpLogin(folder, server.name))}>
                      {busy === server.name ? t('Waiting for sign-in…') : t('Sign in')}
                    </button>
                  )}
                  {server.state === 'connected' && server.target.startsWith('http') && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpLogout(folder, server.name))}>{t('Sign out')}</button>
                  )}
                  {server.project && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpSwitch(folder, server.name, server.off))}>
                      {server.off ? t('Turn on') : t('Turn off')}
                    </button>
                  )}
                  {!server.name.includes(':') && (
                    <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => window.oyakata.mcpRemove(folder, server.name))}>{t('Remove')}</button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>}
      <details className="mcp-add">
        <summary>{t('Add a server')}</summary>
        <div className="setting">
          <label className="setting-name" htmlFor="mcp-name">{t('Name')}</label>
          <input id="mcp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
        </div>
        <div className="setting">
          <label className="setting-name" htmlFor="mcp-kind">{t('Kind')}</label>
          <select id="mcp-kind" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.currentTarget.value as McpTransport })}>
            <option value="stdio">{t('A program on this computer')}</option>
            <option value="http">{t('A web address (HTTP)')}</option>
            <option value="sse">{t('A web address (SSE)')}</option>
          </select>
        </div>
        <div className="setting">
          <label className="setting-name" htmlFor="mcp-target">{form.transport === 'stdio' ? t('Command') : t('Address')}</label>
          <input id="mcp-target" value={form.target} placeholder={form.transport === 'stdio' ? 'npx' : 'https://example.com/mcp'} onChange={(e) => setForm({ ...form, target: e.currentTarget.value })} />
        </div>
        {form.transport === 'stdio' && <>
          <div className="setting">
            <label className="setting-name" htmlFor="mcp-args">{t('Arguments')}</label>
            <input id="mcp-args" value={form.args} placeholder="-y some-server" onChange={(e) => setForm({ ...form, args: e.currentTarget.value })} />
          </div>
          <div className="setting">
            <label className="setting-name" htmlFor="mcp-env">{t('Variables')}</label>
            <textarea id="mcp-env" rows={2} value={form.env} placeholder="API_KEY=…" onChange={(e) => setForm({ ...form, env: e.currentTarget.value })} />
          </div>
        </>}
        <div className="setting">
          <label className="setting-name" htmlFor="mcp-scope">{t('Available to')}</label>
          <select id="mcp-scope" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.currentTarget.value as McpScope })}>
            <option value="local">{t('Only me, in this folder')}</option>
            <option value="project">{t('Everyone on this project (.mcp.json)')}</option>
            <option value="user">{t('Me, in every folder')}</option>
          </select>
        </div>
        <p><button type="button" className="mini" disabled={busy !== null || !form.name.trim() || !form.target.trim()} onClick={submit}>{t('Add server')}</button></p>
      </details>
    </div>
  )
}
