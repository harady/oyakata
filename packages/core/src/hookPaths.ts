// The paths of the app's local endpoint (main/hookServer.ts).
//
// Each session gets its own token, derived from the app's secret and the
// session's ID (`token = hmac(secret, sessionId)`), so a session's hooks,
// status line and `oyakata` command can speak only for that session: a
// token taken from one session's environment or settings does not work for
// another. The bare secret is used only by the endpoint shared by all
// sessions (Grok Build's hook, installed once), which names no session.

export type HookKind = 'hook' | 'usage' | 'cli'

const KINDS: ReadonlySet<string> = new Set<HookKind>(['hook', 'usage', 'cli'])

/** The path and query for one session's endpoint of a kind. */
export function sessionHookPath(kind: HookKind, token: string, sessionId: string): string {
  return `/${kind}/${token}?session=${encodeURIComponent(sessionId)}`
}

/** The path of the endpoint shared by all sessions (hooks only; it names no session). */
export function sharedHookPath(secret: string): string {
  return `/hook/${secret}`
}

/**
 * Who a request speaks for. `token` and `secret` are compared by the caller:
 * `hmac` makes a session's token, `same` compares two strings in constant time.
 * Null for anything that is not a valid request.
 */
export function readHookPath(
  pathname: string,
  query: URLSearchParams,
  secret: string,
  hmac: (sessionId: string) => string,
  same: (a: string, b: string) => boolean,
): { kind: HookKind; sessionId: string } | null {
  const m = /^\/([a-z]+)\/([0-9a-f]+)$/.exec(pathname)
  if (!m || !KINDS.has(m[1]!)) return null
  const kind = m[1] as HookKind
  const key = m[2]!
  const sessionId = query.get('session') ?? ''
  if (sessionId) return same(key, hmac(sessionId)) ? { kind, sessionId } : null
  // Without a session: only the shared hook endpoint, with the secret itself.
  return kind === 'hook' && same(key, secret) ? { kind, sessionId: '' } : null
}
