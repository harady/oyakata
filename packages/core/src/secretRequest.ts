// An agent that needs a key or a password the person has to give asks for it with a card, not in
// the conversation: the value goes from the person to a file only they can read, and the agent is
// told the file's path. The value is never in the conversation, the command line, or any reply.

/** What a session's agent asks for: only words about the secret, never the secret. */
export interface SecretRequest {
  id: string
  sessionId: string
  /** What is asked for, as the card's title. */
  label: string
  /** What it is for, and where to get it. */
  reason?: string
  /** A page where the person can get it; shown as text, opened only if the person chooses. */
  url?: string
  /** The time the card waits for an answer. */
  expiresAt: number
}

export const SECRET_LABEL_MAX = 120
export const SECRET_REASON_MAX = 500
export const SECRET_URL_MAX = 300
export const SECRET_VALUE_MAX = 20_000
/** How long the card waits for the person, unless the agent asks for less. */
export const SECRET_WAIT_MS = 10 * 60_000
/** How long the file of a saved value stays, if the session does not end first. */
export const SECRET_KEEP_MS = 24 * 60 * 60_000

/**
 * How long one call of the command waits before the app answers that the card is still open, and the
 * command asks again. A session host left running by an earlier version gives a command up after
 * 170 seconds, so this stays under it (see CLI_SCRIPT and CLI_ANSWER_MS).
 */
export const SECRET_POLL_MS = 150_000
/** How long after that answer the command has to ask again, before it is taken to be gone. */
export const SECRET_GONE_MS = 30_000

export type SecretCommand =
  | { kind: 'secret-request'; label: string; reason?: string; url?: string }
  /** The command asking again about its own request (not typed by a person). */
  | { kind: 'secret-wait'; id: string }

const USAGE = 'oyakata secret request --label "What is asked for" [--reason "What it is for"] [--url https://…]'

/** `oyakata secret request …`: the words about the secret, checked. */
export function parseSecretCommand(action: string | undefined, rest: readonly string[]): SecretCommand | { ok: false; message: string } {
  if (action === 'wait') {
    const id = rest.length === 1 ? /^--id=([0-9a-f]{16})$/.exec(rest[0]!)?.[1] : undefined
    return id ? { kind: 'secret-wait', id } : { ok: false, message: `oyakata: use ${USAGE}` }
  }
  if (action !== 'request') return { ok: false, message: `oyakata: use ${USAGE}` }
  const given: Record<string, string> = {}
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    if (!word.startsWith('--')) return { ok: false, message: `oyakata: unexpected "${word}"; use ${USAGE}` }
    const eq = word.indexOf('=')
    const flag = eq >= 0 ? word.slice(2, eq) : word.slice(2)
    if (!['label', 'reason', 'url'].includes(flag)) return { ok: false, message: `oyakata: unknown option "--${flag}"; use ${USAGE}` }
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return { ok: false, message: `oyakata: --${flag} needs a value; use ${USAGE}` }
    if (flag in given) return { ok: false, message: `oyakata: --${flag} is given twice` }
    given[flag] = value
  }
  const label = clean(given.label, SECRET_LABEL_MAX)
  if (!label) return { ok: false, message: `oyakata: say what is asked for with --label; use ${USAGE}` }
  const reason = lines(given.reason, SECRET_REASON_MAX)
  const url = webAddress(given.url)
  if (given.url && !url) return { ok: false, message: 'oyakata: --url must be an http or https address' }
  return { kind: 'secret-request', label, ...(reason ? { reason } : {}), ...(url ? { url } : {}) }
}

function clean(text: string | undefined, max: number): string {
  // Control characters out; the card shows plain text.
  return (text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
}

/**
 * As `clean`, but the lines stay, as steps are read one under another, with one empty line between
 * them at most. What is cut at the end shows that it was.
 */
function lines(text: string | undefined, max: number): string {
  const kept = (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return kept.length <= max ? kept : kept.slice(0, max - 1).trimEnd() + '…'
}

function webAddress(text: string | undefined): string | undefined {
  if (!text) return undefined
  try {
    const url = new URL(text.trim())
    return (url.protocol === 'https:' || url.protocol === 'http:') && text.length <= SECRET_URL_MAX && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

/** What the agent is told, for each way the card can end. Never the value. */
export function secretReply(outcome: { saved: string } | 'declined' | 'timed_out' | 'cancelled'): { ok: boolean; message: string } {
  if (typeof outcome === 'object') {
    return {
      ok: true,
      message: `Saved. The value is in the file ${outcome.saved}, readable only by the person. Read it where you need it, for example "$(cat <file>)" in a command, and never print it or write it into a file in the project. The file is removed when this session ends, or after a day.`,
    }
  }
  const why = { declined: 'The person declined to give it.', timed_out: 'The person did not answer in time.', cancelled: 'The request was cancelled (the session or the app was closed).' }[outcome]
  return { ok: false, message: `${why} Do not ask again for the same thing; say what is blocked and go on with what you can do without it.` }
}

/**
 * For a command of an earlier version, which cannot ask again: told before the session host gives it
 * up, with where the value will be.
 */
export function secretLaterReply(path: string): { ok: boolean; message: string } {
  return {
    ok: false,
    message: `Not given yet. The card stays open for a few more minutes. If the person gives the value, it will be in the file ${path}: look for the file before you need it, read it there, and never print it or write it into a file in the project. Do not ask again for the same thing.`,
  }
}

/** The name Claude Code gives the tool: `mcp__<server>__<tool>`. */
export const CLAUDE_SECRET_TOOL = 'mcp__oyakata__request_secret'
/** The tool that shows an HTML figure or table in the chat (see `visualOf` in chat.ts). */
export const CLAUDE_HTML_TOOL = 'mcp__oyakata__show_html'

/**
 * The MCP server file for a Claude Code session (`--mcp-config`): the app's own program, run as
 * Node, with the command's script in its server mode. The session's variables reach it as they
 * reach the `oyakata` command, so it needs nothing written here.
 */
export function claudeSecretServer(runtime: string, script: string): { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> } {
  return { mcpServers: { oyakata: { command: runtime, args: [script, 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1' } } } }
}
