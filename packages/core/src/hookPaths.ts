// The paths of the app's local endpoint (main/hookServer.ts).
//
// Each session gets its own token for each kind of endpoint, derived from the
// app's secret, the kind and the session's ID (`hookToken`), so a session's
// hooks, status line and `oyakata` command can speak only for that session,
// and only for what each is for: a token taken from one session's settings
// file does not work for another session, nor for its command. The endpoint
// shared by all sessions (Grok Build's hook, installed once) names no session
// and has a key of its own, unrelated to the secret the tokens come from.

export type HookKind = 'hook' | 'usage' | 'cli'

const KINDS: ReadonlySet<string> = new Set<HookKind>(['hook', 'usage', 'cli'])

/** What a session's token for a kind of endpoint is made from (the HMAC's data). */
export function hookTokenInput(kind: HookKind, sessionId: string): string {
  return `${kind}\0${sessionId}`
}

/** The path and query for one session's endpoint of a kind. */
export function sessionHookPath(kind: HookKind, token: string, sessionId: string): string {
  return `/${kind}/${token}?session=${encodeURIComponent(sessionId)}`
}

/**
 * The variable a session on another machine is given its hooks' token in: its settings file there
 * names it, and holds no token (see claudeHookSettings), and its hooks send it in a header.
 */
export const HOOK_TOKEN_VAR = 'OYAKATA_HOOK_TOKEN'

/** The path and query for one session's endpoint of a kind, its token sent in a header (see readHookPath). */
export function sessionHeaderHookPath(kind: HookKind, sessionId: string): string {
  return `/${kind}?session=${encodeURIComponent(sessionId)}`
}

/** The path of the endpoint shared by all sessions (hooks only; it names no session). */
export function sharedHookPath(sharedKey: string): string {
  return `/hook/${sharedKey}`
}

/**
 * Who a request speaks for. `token` makes a session's token for a kind (an HMAC
 * of `hookTokenInput`), `same` compares two strings in constant time, and
 * `sharedKey` is the shared endpoint's own key. Null for anything that is not
 * a valid request. `formerCli` says whether a key is one the session's `oyakata` command was given
 * before the app started again (see CLI_TOKENS_DIR); only that command's.
 */
export function readHookPath(
  pathname: string,
  query: URLSearchParams,
  sharedKey: string,
  token: (kind: HookKind, sessionId: string) => string,
  same: (a: string, b: string) => boolean,
  formerCli?: (sessionId: string, key: string) => boolean,
  /** The request's Authorization header: `Bearer <token>` stands for the token in the path, for a session's endpoint only. */
  authorization?: string,
): { kind: HookKind; sessionId: string } | null {
  const byHeader = /^\/([a-z]+)$/.exec(pathname)
  if (byHeader) {
    const sent = /^Bearer ([0-9a-f]+)$/.exec(authorization ?? '')
    if (!sent || !query.get('session')) return null
    pathname = `/${byHeader[1]}/${sent[1]}`
  }
  const m = /^\/([a-z]+)\/([0-9a-f]+)$/.exec(pathname)
  if (!m || !KINDS.has(m[1]!)) return null
  const kind = m[1] as HookKind
  const key = m[2]!
  const sessionId = query.get('session') ?? ''
  if (sessionId) return same(key, token(kind, sessionId)) || (kind === 'cli' && !!formerCli?.(sessionId, key)) ? { kind, sessionId } : null
  // Without a session: only the shared hook endpoint, with its own key.
  return kind === 'hook' && same(key, sharedKey) ? { kind, sessionId: '' } : null
}
