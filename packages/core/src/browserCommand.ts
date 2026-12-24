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
