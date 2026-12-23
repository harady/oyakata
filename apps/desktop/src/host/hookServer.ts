// Local endpoint for agent status hooks. Run by the session host (src/host/index.ts), so it keeps
// its address while the app is away; by the app itself when there is no host.
//
// Listens on 127.0.0.1 only, on a random port, and accepts requests only on a
// path that contains a token: each session's own (derived from a random
// secret generated at startup and the session's ID), so a session can speak
// only for itself (see hookPaths.ts in @oyakata/core). Claude Code sessions
// post here through HTTP hooks (see `claudeHookSettings`); Codex sessions
// through a relay script (see `codexHookRelay`). Both send the hook JSON with
// `hook_event_name` and `session_id`. Claude Code's status line relay posts
// its payload to `/usage/…`. The `oyakata` command run inside a session posts
// to `/cli/…` (see `CLI_SCRIPT`) and gets back the text to print.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { cliTokensFileName, hookTokenInput, isLocalHost, parseClaudeHookPayload, readHookPath, sessionHeaderHookPath, sessionHookPath, sharedHookPath, type CliReply, type HookKind } from '@oyakata/core'
import type { AgentEvent } from '../shared/api'

const MAX_BODY = 1024 * 1024

/** What the sessions' addresses are made from: the port, and the keys their tokens come from. */
export interface HookKeys {
  port: number
  secret: string
  sharedKey: string
  /** It takes a session's token in a header too (see readHookPath); hosts before that do not say so. */
  byHeader?: boolean
}

export interface HookServer {
  /** The URL a session's hooks should post to. */
  endpointFor(sessionId: string): string
  /** The URL without a session, for hooks shared by several sessions (Grok Build). */
  baseEndpoint(): string
  /** The URL a session's Claude Code status line relay posts its payload to. */
  usageEndpoint(sessionId: string): string
  /** The URL a session's `oyakata` command posts to. */
  cliEndpoint(sessionId: string): string
  /** The URL a session's hooks post to with their token in a header (see headerTokenFor), not in the URL. */
  headerEndpointFor(sessionId: string): string
  /** The token a session's hooks send in that header. */
  headerTokenFor(sessionId: string): string
  close(): void
}

/** Equal strings, compared in constant time. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Holds a Claude Code permission request until the user answers in the chat.
 * Returns false when it does not hold it; the request is then answered at
 * once with no decision. `gone` is called if Claude Code hangs up first.
 * `reply(null)` lets a held request go with no decision after all.
 */
export type PermissionHolder = (sessionId: string, body: unknown, reply: (body: string | null) => void, gone: (cb: () => void) => void) => boolean

/** The one-way hash of a token that the app keeps (see CLI_TOKENS_DIR). */
export function cliTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Whether `key` is a token the session's `oyakata` command was given before the app started again:
 * its hash is among those kept in `dir` for the session (see CLI_TOKENS_DIR). Read only when a
 * key is not the session's token now, so seldom.
 */
export function formerCliToken(dir: string, sessionId: string, key: string): boolean {
  let saved: string
  try {
    saved = readFileSync(join(dir, cliTokensFileName(sessionId)), 'utf8')
  } catch {
    return false
  }
  const hash = cliTokenHash(key)
  return saved.split(/\r?\n/).some((line) => line.length === hash.length && same(line, hash))
}

/** A session's token for one kind of address, from the secret. */
function tokenFrom(secret: string, kind: HookKind, sessionId: string): string {
  return createHmac('sha256', secret).update(hookTokenInput(kind, sessionId)).digest('hex')
}

/** The sessions' addresses, made from the server's port and keys (see HookKeys). */
export function hookEndpoints(keys: HookKeys, close: () => void = () => {}): HookServer {
  const base = `http://127.0.0.1:${keys.port}`
  return {
    baseEndpoint: () => `${base}${sharedHookPath(keys.sharedKey)}`,
    usageEndpoint: (sessionId) => `${base}${sessionHookPath('usage', tokenFrom(keys.secret, 'usage', sessionId), sessionId)}`,
    cliEndpoint: (sessionId) => `${base}${sessionHookPath('cli', tokenFrom(keys.secret, 'cli', sessionId), sessionId)}`,
    endpointFor: (sessionId) => `${base}${sessionHookPath('hook', tokenFrom(keys.secret, 'hook', sessionId), sessionId)}`,
    headerEndpointFor: (sessionId) => `${base}${sessionHeaderHookPath('hook', sessionId)}`,
    headerTokenFor: (sessionId) => tokenFrom(keys.secret, 'hook', sessionId),
    close,
  }
}

/** The address a request asks for; null for one that cannot be read. */
function addressAsked(requestUrl: string | undefined): URL | null {
  try {
    return new URL(requestUrl ?? '/', 'http://127.0.0.1')
  } catch {
    return null
  }
}

export async function startHookServer(
  onEvent: (event: AgentEvent) => void,
  holdPermission?: PermissionHolder,
  /** A status line payload, and the session its token proved. */
  onStatusLine?: (payload: unknown, sessionId: string) => void,
  /** A session's `oyakata` command; `sessionId` is the one its token proved. */
  onCli?: (payload: unknown, sessionId: string) => Promise<CliReply>,
  /** Where the hashes of the tokens sessions' commands were given before are kept (see CLI_TOKENS_DIR). */
  cliTokensDir?: string,
): Promise<HookServer & { keys: HookKeys }> {
  // The key the sessions' tokens come from is kept by whoever runs the server (and the app it
  // runs for); the shared endpoint, whose address is written to a file every session can read,
  // has a key of its own.
  const secret = randomBytes(32).toString('hex')
  const sharedKey = randomBytes(16).toString('hex')
  const token = (kind: HookKind, sessionId: string) => tokenFrom(secret, kind, sessionId)
  const former = cliTokensDir ? (sessionId: string, key: string) => formerCliToken(cliTokensDir, sessionId, key) : undefined
  const server: Server = createServer((req, res) => {
    // The addresses given out are all 127.0.0.1 (see hostHeader.ts in @oyakata/core).
    if (!isLocalHost(req.headers.host)) {
      res.writeHead(403).end()
      return
    }
    const url = addressAsked(req.url)
    const who = url && req.method === 'POST' ? readHookPath(url.pathname, url.searchParams, sharedKey, token, same, former, req.headers.authorization) : null
    if (!url || !who) {
      res.writeHead(404).end()
      return
    }
    // Without a session, the renderer matches the event by the vendor's session ID (Grok Build).
    const { sessionId } = who
    const usage = who.kind === 'usage'
    const cli = who.kind === 'cli'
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
        else onCli(payload, sessionId).then(answer, (err) => answer({ ok: false, message: `oyakata: ${err instanceof Error ? err.message : String(err)}` }))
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
            if (res.writableEnded || res.destroyed) return
            if (reply === null) res.writeHead(204).end()
            else res.writeHead(200, { 'content-type': 'application/json' }).end(reply)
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
  const keys: HookKeys = { port, secret, sharedKey }
  return { ...hookEndpoints(keys, () => server.close()), keys }
}
