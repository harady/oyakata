// Local endpoint for agent status hooks.
//
// Listens on 127.0.0.1 only, on a random port, and accepts requests only on a
// path that contains a random secret generated at startup. Claude Code
// sessions post here through HTTP hooks (see `claudeHookSettings` in
// @oyakata/core); Codex sessions through a relay script (see `codexHookRelay`).
// Both send the hook JSON with `hook_event_name` and `session_id`.
// Claude Code's status line relay posts its payload to `/usage/<secret>?session=<id>`.
// The `oyakata` command run inside a session posts to `/cli/<secret>` (see
// `CLI_SCRIPT` in @oyakata/core) and gets back the text to print.

import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parseClaudeHookPayload, type CliReply } from '@oyakata/core'
import type { AgentEvent } from '../shared/api'

const MAX_BODY = 1024 * 1024

export interface HookServer {
  /** The URL a session's hooks should post to. */
  endpointFor(sessionId: string): string
  /** The URL without a session, for hooks shared by several sessions. */
  baseEndpoint(): string
  /** The URL a Claude Code status line relay posts its payload to. */
  usageEndpoint(): string
  /** The URL the `oyakata` command posts to. */
  cliEndpoint(): string
  close(): void
}

/**
 * Holds a Claude Code permission request until the user answers in the chat.
 * Returns false when it does not hold it; the request is then answered at
 * once with no decision. `gone` is called if Claude Code hangs up first.
 */
export type PermissionHolder = (sessionId: string, body: unknown, reply: (body: string) => void, gone: (cb: () => void) => void) => boolean

export async function startHookServer(
  onEvent: (event: AgentEvent) => void,
  holdPermission?: PermissionHolder,
  /** A status line payload, and the session it came from (empty when the relay named none). */
  onStatusLine?: (payload: unknown, sessionId: string) => void,
  onCli?: (payload: unknown) => Promise<CliReply>,
): Promise<HookServer> {
  const secret = randomBytes(16).toString('hex')
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    // Without a session, the renderer matches the event by the vendor's session ID (Grok Build).
    const sessionId = url.searchParams.get('session') ?? ''
    const usage = url.pathname === `/usage/${secret}`
    const cli = url.pathname === `/cli/${secret}`
    if (req.method !== 'POST' || (!usage && !cli && url.pathname !== `/hook/${secret}`)) {
      res.writeHead(404).end()
      return
    }
    let body = ''
    let tooBig = false
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      if (tooBig) return
      body += chunk
      if (body.length > MAX_BODY) tooBig = true
    })
    req.on('end', () => {
      let payload: unknown = null
      try {
        if (!tooBig) payload = JSON.parse(body)
      } catch {
        // Fall back to the event name in the URL.
      }
      if (cli) {
        const answer = (reply: CliReply) => {
          if (!res.writableEnded && !res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
        }
        if (tooBig || !onCli) answer({ ok: false, message: 'oyakata: the app cannot take this request' })
        else onCli(payload).then(answer, (err) => answer({ ok: false, message: `oyakata: ${err instanceof Error ? err.message : String(err)}` }))
        return
      }
      if (usage) {
        res.writeHead(204).end()
        if (payload) onStatusLine?.(payload, sessionId)
        return
      }
      // Claude Code's hooks name the event in the URL; Codex's relay only in the payload.
      const named = payload && typeof payload === 'object' ? (payload as { hook_event_name?: unknown }).hook_event_name : undefined
      const eventName = url.searchParams.get('event') ?? (typeof named === 'string' ? named : null)
      const held =
        !tooBig &&
        eventName === 'PermissionRequest' &&
        !!holdPermission?.(
          sessionId,
          payload,
          (reply) => {
            if (!res.writableEnded && !res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(reply)
          },
          (cb) => res.on('close', () => {
            if (!res.writableEnded) cb()
          }),
        )
      // An empty 2xx response tells the agent the hook made no decision.
      if (!held) res.writeHead(204).end()
      if (tooBig) return
      const event = parseClaudeHookPayload(url.searchParams.get('event'), payload)
      if (!event) return
      const notification = url.searchParams.get('notification')
      if (notification && !event.notificationType) event.notificationType = notification
      onEvent({ ...event, sessionId })
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    baseEndpoint: () => `http://127.0.0.1:${port}/hook/${secret}`,
    usageEndpoint: () => `http://127.0.0.1:${port}/usage/${secret}`,
    cliEndpoint: () => `http://127.0.0.1:${port}/cli/${secret}`,
    endpointFor: (sessionId) => `http://127.0.0.1:${port}/hook/${secret}?session=${encodeURIComponent(sessionId)}`,
    close: () => server.close(),
  }
}
