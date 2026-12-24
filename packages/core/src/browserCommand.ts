// An agent that works on a web page asks for it with `oyakata browser <verb>`: open a page, read it
// as text with a number on each thing that can be pressed, press or fill one by its number, take a
// picture. Only words are checked here; which tab it is, and whether the person allowed it, is the
// app's to decide (the agent never names a tab).

export type BrowserCommand =
  | { kind: 'browser'; verb: 'open'; url: string }
  | { kind: 'browser'; verb: 'snapshot' }
  | { kind: 'browser'; verb: 'click'; ref: number }
  | { kind: 'browser'; verb: 'type'; ref: number; text: string }
  | { kind: 'browser'; verb: 'screenshot' }

export const BROWSER_URL_MAX = 2000
export const BROWSER_TEXT_MAX = 5000
/** The most of a page's text one snapshot returns. */
export const BROWSER_SNAPSHOT_MAX = 40_000

const USAGE =
  'oyakata browser open <url> | snapshot | click <number> | type <number> <text> | screenshot'

function webAddress(text: string | undefined): string | undefined {
  if (!text || text.length > BROWSER_URL_MAX) return undefined
  try {
    const url = new URL(text.trim())
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

function refNumber(text: string | undefined): number | undefined {
  const m = /^e?(\d{1,6})$/.exec((text ?? '').trim())
  return m ? Number(m[1]) : undefined
}

/** `oyakata browser …`: the words, checked. */
export function parseBrowserCommand(verb: string | undefined, rest: readonly string[]): BrowserCommand | { ok: false; message: string } {
  const bad = (why: string) => ({ ok: false as const, message: `oyakata: ${why}; use ${USAGE}` })
  if (verb === 'snapshot' || verb === 'screenshot') {
    return rest.length ? bad(`"${verb}" takes no more words`) : { kind: 'browser', verb }
  }
  if (verb === 'open') {
    if (rest.length !== 1) return bad('"open" takes one address')
    const url = webAddress(rest[0])
    return url ? { kind: 'browser', verb, url } : bad('the address must be http or https, with no sign-in in it')
  }
  if (verb === 'click') {
    const ref = rest.length === 1 ? refNumber(rest[0]) : undefined
    return ref === undefined ? bad('"click" takes the number of a thing in the last snapshot') : { kind: 'browser', verb, ref }
  }
  if (verb === 'type') {
    const ref = refNumber(rest[0])
    const text = rest.slice(1).join(' ')
    if (ref === undefined || !text) return bad('"type" takes a number and the text')
    if (text.length > BROWSER_TEXT_MAX) return bad(`the text is longer than ${BROWSER_TEXT_MAX} characters`)
    return { kind: 'browser', verb, ref, text }
  }
  return bad(`unknown browser command "${verb ?? ''}"`)
}

const TOOL_PREFIX = 'mcp__oyakata__browser_'
const TOOL_WORDS: Record<string, (input: Record<string, unknown>) => string[]> = {
  open: (i) => [String(i.url ?? '')],
  snapshot: () => [],
  click: (i) => [String(i.ref)],
  type: (i) => [String(i.ref), String(i.text ?? '')],
  screenshot: () => [],
}

/** Whether Claude Code's name for a tool is that of one of the browser tools. The server may still be another of that name. */
export function isBrowserToolName(toolName: unknown): boolean {
  return typeof toolName === 'string' && toolName.startsWith(TOOL_PREFIX) && Object.hasOwn(TOOL_WORDS, toolName.slice(TOOL_PREFIX.length))
}

/**
 * What one of the app's own browser tools is asked to do, when Claude Code asks for leave only because
 * its mode asks for every tool. The card of the site (see main/agentBrowser.ts) is the answer to that.
 * Undefined for anything else, which the person is asked as Claude Code asks it: a tool of another
 * server that goes by the same name; one a rule of the settings says to ask for; plan mode; and a
 * version of Claude Code that does not say why it asks. (Checked with 2.1.358.)
 */
export function browserToolAsk(request: Record<string, unknown>): BrowserCommand | { ok: false; message: string } | undefined {
  const server = request.mcp_server as { name?: unknown; source?: unknown } | null | undefined
  if (!isBrowserToolName(request.tool_name) || !server || typeof server !== 'object') return undefined
  // `dynamic`: given on the command line, as the app does. One of the settings or of a project says so.
  if (server.name !== 'oyakata' || server.source !== 'dynamic') return undefined
  if (request.server_policy_ask_only !== false || request.decision_reason_type !== undefined || request.decision_reason !== undefined) return undefined
  const verb = (request.tool_name as string).slice(TOOL_PREFIX.length)
  const input = request.input && typeof request.input === 'object' ? (request.input as Record<string, unknown>) : {}
  return parseBrowserCommand(verb, TOOL_WORDS[verb]!(input))
}

/**
 * The card that asks the person to let a session's agent use a site in its browser tab, or, where the
 * agent runs with full access, to use the tab at all (`anySite`: it is not asked again for a site).
 */
export interface BrowserAccessRequest {
  id: string
  sessionId: string
  /** The site it asks for (see browserSite.ts); none with `anySite`. */
  site?: { name: string; local: boolean }
  anySite?: true
  /** The site the tab was on before, when a link or a redirect led here. */
  from?: string
  /** The browser holds cookies of the site: the person may be signed in there. */
  cookies?: true
  /** The time the card waits for an answer. */
  expiresAt: number
}

/** The person's answer: for as long as the session runs, for the page the tab is on or is to open, or not. */
export type BrowserAccessAnswer = 'chat' | 'once' | 'decline'

/** How long the card waits for the person. */
export const BROWSER_ACCESS_WAIT_MS = 10 * 60_000
