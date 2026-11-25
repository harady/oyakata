// Local endpoint for agent status hooks.
//
// Listens on 127.0.0.1 only, on a random port, and accepts requests only on a
// path that contains a random secret generated at startup. Claude Code
// sessions post here through HTTP hooks (see `claudeHookSettings` in
// @oyakata/core); Codex sessions through a relay script (see `codexHookRelay`).
// Both send the hook JSON with `hook_event_name` and `session_id`.

import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parseClaudeHookPayload } from '@oyakata/core'
import type { AgentEvent } from '../shared/api'

const MAX_BODY = 1024 * 1024

export interface HookServer {
  /** The URL a session's hooks should post to. */
  endpointFor(sessionId: string): string
  /** The URL without a session, for hooks shared by several sessions. */
  baseEndpoint(): string
  close(): void
}

export async function startHookServer(onEvent: (event: AgentEvent) => void): Promise<HookServer> {
  const secret = randomBytes(16).toString('hex')
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    // Without a session, the renderer matches the event by the vendor's session ID (Grok Build).
    const sessionId = url.searchParams.get('session') ?? ''
    if (req.method !== 'POST' || url.pathname !== `/hook/${secret}`) {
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
      // An empty 2xx response tells the agent the hook made no decision.
      res.writeHead(204).end()
      if (tooBig) return
      let payload: unknown = null
      try {
        payload = JSON.parse(body)
      } catch {
        // Fall back to the event name in the URL.
      }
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
    endpointFor: (sessionId) => `http://127.0.0.1:${port}/hook/${secret}?session=${encodeURIComponent(sessionId)}`,
    close: () => server.close(),
  }
}
