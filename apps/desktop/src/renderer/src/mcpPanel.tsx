import { useEffect, useRef, useState } from 'react'
import type { LiveMcpServer, LiveMcpState } from '@oyakata/core'
import type { StreamMcpOp, StreamMcpResult } from '../../shared/api'
import { t } from './i18n'

const STATE_WORDS: Record<LiveMcpState, string> = {
  connected: 'Connected',
  'needs-auth': 'Sign-in needed',
  failed: 'Failed to connect',
  pending: 'Connecting…',
  disabled: 'Off',
  unknown: 'Unknown',
}

/**
 * `/mcp` in a Claude chat that runs with no terminal: how each MCP server stands in this chat, and
 * turning one on or off, connecting it again, and signing in. The chat answers for itself, so what is
 * shown is what it has; signing in goes through Claude Code's own `claude mcp login`, for the chat's
 * account (`account`: its folder), and the chat is then asked to connect that server again.
 */
export function McpPanel({ sessionId, folder, account, onClose }: { sessionId: string; folder: string; account?: string; onClose: () => void }) {
  const [servers, setServers] = useState<LiveMcpServer[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  const ask = async (op: StreamMcpOp): Promise<StreamMcpResult> => {
    const result = await window.oyakata.streamMcp(sessionId, op).catch((): StreamMcpResult => ({ ok: false, error: '' }))
    if (!alive.current) return result
    if (result.ok) setServers(result.servers)
    else setMessage(result.error === 'timeout' ? t('Claude Code did not answer in time.') : result.error === 'not-running' ? t('This chat is not running.') : t('The change could not be made.'))
    return result
  }
  useEffect(() => {
    void ask({ kind: 'status' })
  }, [sessionId])
  const run = async (name: string, act: () => Promise<unknown>) => {
    setBusy(name)
    setMessage('')
    await act()
    if (alive.current) setBusy(null)
  }
  const signIn = async (name: string) => {
    const signed = await window.oyakata.mcpLogin(folder, name, account).catch((): { ok: false; error: string } => ({ ok: false, error: '' }))
    if (!signed.ok) {
      if (alive.current) setMessage(signed.error || t('The sign-in could not be completed.'))
      return
    }
    await ask({ kind: 'reconnect', name })
  }
  return (
    <section className="side-question mcp-panel" aria-label={t('MCP servers')} onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
      <header>
        <strong>{t('MCP servers')}</strong>
        <button type="button" className="mini" aria-label={t('Close MCP servers')} title={t('Close MCP servers')} onClick={onClose}>×</button>
      </header>
      {message && <p className="hint" role="status">{message}</p>}
      {servers === null ? (message ? null : <p className="hint">{t('Checking…')}</p>)
        : servers.length === 0 ? <p className="hint">{t('No MCP servers are set up.')}</p>
        : <ul className="mcp-rows">
          {servers.map((server) => (
            <li key={server.name} data-state={server.state}>
              <span className="mcp-name">{server.name}</span>
              <span className={`mcp-state ${server.state}`}>{t(STATE_WORDS[server.state])}</span>
              {server.error && <span className="hint mcp-target">{server.error}</span>}
              <span className="mcp-actions">
                {server.state === 'needs-auth' && folder && (
                  <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => signIn(server.name))}>
                    {busy === server.name ? t('Waiting for sign-in…') : t('Sign in')}
                  </button>
                )}
                {server.state !== 'disabled' && server.state !== 'pending' && (
                  <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => ask({ kind: 'reconnect', name: server.name }))}>{t('Reconnect')}</button>
                )}
                {server.state !== 'pending' && (
                  <button type="button" className="mini" disabled={busy !== null} onClick={() => void run(server.name, () => ask({ kind: 'toggle', name: server.name, enabled: server.state === 'disabled' }))}>
                    {server.state === 'disabled' ? t('Turn on') : t('Turn off')}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>}
    </section>
  )
}
