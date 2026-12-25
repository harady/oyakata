// Another computer of the person's, opened in a tab: the page its Oyakata serves for a phone (see
// Settings → Phone there), reached at an address of its own. A computer is known by an ID made from
// that address alone, so the tab's storage can be tied to it and nothing else.

import type { AttentionSummary, SessionStatus } from './status.ts'

import { parseRelayInvite } from './relay.ts'
import { isPersonsTurn } from './yourTurn.ts'

export interface OtherComputer {
  id: string
  /** As that computer calls itself, or its host until it has said. */
  name: string
}

/** The most kept; one more, and the one opened longest ago is forgotten (see computerTooMany). */
export const OTHER_COMPUTERS_MAX = 20
/** The most read back: more than are kept, since one whose key could not be removed yet stays in the list. */
const READ_MAX = 100
const NAME_MAX = 60

/** The title of another computer's page: how many there wait for the person ("(!1 ✓2) Name"), then its name. */
export function otherComputerTitle(name: string, { needsApproval, waiting }: AttentionSummary): string {
  const counts = [needsApproval > 0 && `!${needsApproval}`, waiting > 0 && `✓${waiting}`].filter(Boolean).join(' ')
  return counts ? `(${counts}) ${name}` : name
}

/** The two apart again. An older app says only its name. */
export function readOtherComputerTitle(title: string): { name: string } & AttentionSummary {
  const [, , asks, , done, name] = /^\((!(\d{1,4}))? ?(✓(\d{1,4}))?\) (.+)$/s.exec(title) ?? []
  return name && (asks || done) ? { name, needsApproval: Number(asks ?? 0), waiting: Number(done ?? 0) } : { name: title, needsApproval: 0, waiting: 0 }
}

/**
 * What another computer's page tells the app whose tab it is in of that computer's sessions, to list
 * them beside its own (see mobile/pageList.ts). Only what a row shows: no conversation, no folder.
 */
export interface ComputerList {
  /** Which telling this is: asked with it, the page answers once it has another. */
  rev: string
  /** Whether the page reaches its computer now; if not, these are the sessions it saw last. */
  live: boolean
  sessions: ComputerListSession[]
  /** The page is not paired with its computer (any more): none of its sessions are to be shown. */
  unpaired?: true
}

export interface ComputerListSession {
  id: string
  /** Empty for one with no name that can be seen: shown by its agent. */
  title: string
  projectName?: string
  vendor: string
  /** Missing for a status this app does not know (from a newer one). */
  status?: SessionStatus
  unread: boolean
  /** With `unread`: what it finished was a turn another agent asked for, not one of the person's. */
  forAgent?: true
  /** When it last changed to what it is doing now. */
  since: number
}

/** The most sessions taken from one computer. */
export const COMPUTER_LIST_MAX = 200
/**
 * The most characters the page's answer may have: the most sessions, each of the most a row holds
 * (its text one line of at most 200 characters, a quote or a backslash in it written twice), with room.
 */
export const COMPUTER_LIST_TEXT_MAX = 256 * 1024
const LIST_REV = /^[a-z0-9]{1,16}:\d{1,12}$/
const LIST_ID = /^[A-Za-z0-9_-]{1,80}$/
const LIST_VENDOR = /^[a-z0-9][a-z0-9-]{0,39}$/
const LIST_TEXT_MAX = 200
const STATUSES: Record<SessionStatus, true> = { 'not-started': true, running: true, working: true, 'needs-approval': true, waiting: true, background: true, quiet: true, exited: true }
// Controls and line breaks part words; format characters (those that turn the writing direction among
// them), private and unassigned ones, halves of a character, and letters drawn as nothing or as a blank go.
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu
const UNSEEN = /[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u{2800}]/gu

/** Text from another computer as one line that shows all it holds, or null when nothing is left. */
function listText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.slice(0, max * 4).replace(BREAKS, ' ').replace(UNSEEN, '').replace(/\s+/g, ' ').trim()
  return text ? [...text].slice(0, max).join('') : null
}

/** A session as a row takes it, or null for one that is not a session. */
function listRow(s: unknown): ComputerListSession | null {
  if (!s || typeof s !== 'object') return null
  const { id, title, projectName, vendor, status, unread, forAgent, replyWaits, since } = s as Record<string, unknown>
  if (typeof id !== 'string' || !LIST_ID.test(id) || typeof vendor !== 'string' || !LIST_VENDOR.test(vendor)) return null
  const project = listText(projectName, LIST_TEXT_MAX)
  return {
    id,
    title: listText(title, LIST_TEXT_MAX) ?? '',
    ...(project ? { projectName: project } : {}),
    vendor,
    // At rest or not started with its last answer still unread, it is shown as finished, as on that computer.
    ...(replyWaits === true ? { status: 'waiting' as const } : typeof status === 'string' && Object.hasOwn(STATUSES, status) ? { status: status as SessionStatus } : {}),
    unread: unread === true,
    ...(unread === true && forAgent === true ? { forAgent: true as const } : {}),
    since: typeof since === 'number' && Number.isFinite(since) && since > 0 ? since : 0,
  }
}

/** Rows of sessions, each once, at most so many. */
function listRows(sessions: readonly unknown[], most: number): ComputerListSession[] {
  const seen = new Set<string>()
  const list: ComputerListSession[] = []
  for (const s of sessions) {
    if (list.length === most) break
    const row = listRow(s)
    if (!row || seen.has(row.id)) continue
    seen.add(row.id)
    list.push(row)
  }
  return list
}

/**
 * A list another computer's page told, as this app takes it: it comes from another computer, so its
 * shape is checked, its text made one line without what cannot be seen, and its length held. Null
 * when it is not a list at all; a session that is not one is left out.
 */
export function readComputerList(value: unknown): ComputerList | null {
  if (!value || typeof value !== 'object') return null
  const { rev, live, sessions } = value as Record<string, unknown>
  if (typeof rev !== 'string' || !LIST_REV.test(rev) || typeof live !== 'boolean' || !Array.isArray(sessions)) return null
  const { unpaired } = value as Record<string, unknown>
  return { rev, live, sessions: listRows(sessions.slice(0, COMPUTER_LIST_MAX), COMPUTER_LIST_MAX), ...(unpaired === true ? { unpaired: true as const } : {}) }
}

/** The page's answer, as text no longer than it may be (see computerListAsk), read as a list; null when it is none. */
export function readComputerListText(text: unknown): ComputerList | null {
  if (typeof text !== 'string' || !text || text.length > COMPUTER_LIST_TEXT_MAX) return null
  try {
    return readComputerList(JSON.parse(text))
  } catch {
    return null
  }
}

/** Waits for the person, as that computer counts it (see phoneTurns); one whose status this app does not know, by its answer alone. */
const waitsForYou = (s: ComputerListSession) => s.vendor !== 'shell' && isPersonsTurn(s.status ?? 'waiting', s.unread, s.forAgent === true)

/** A computer's sessions as its rows go: those waiting for the person first, the longest waiting at the top; then the rest, the latest first. */
export function computerListRows(sessions: readonly ComputerListSession[]): ComputerListSession[] {
  const waiting = sessions.filter(waitsForYou).sort((a, b) => a.since - b.since)
  const rest = sessions.filter((s) => !waitsForYou(s)).sort((a, b) => b.since - a.since)
  return [...waiting, ...rest]
}

/**
 * What a page tells the app of its sessions (see mobile/pageList.ts): only what a row shows, its text
 * as the app takes it, those that go first in the rows when there are more than may be told.
 */
export function computerListText(rev: string, live: boolean, sessions: readonly unknown[], unpaired = false): string {
  const rows = computerListRows(listRows(sessions, Infinity)).slice(0, COMPUTER_LIST_MAX)
  return JSON.stringify({ rev, live, sessions: rows, ...(unpaired ? { unpaired: true } : {}) })
}

/**
 * The one thing the app runs in another computer's page: ask for its list, answered at once when it
 * has another than `rev` (none yet: any), else once it has. Null from a page that tells none (an older one).
 * The answer is taken as text, and only up to so long, before it leaves the page: the length of a
 * string is not the page's to make up, so a larger answer never reaches the app ('' in its place).
 */
export function computerListAsk(rev: string | null): string {
  const since = rev !== null && LIST_REV.test(rev) ? rev : ''
  return `typeof window.oyakataList !== 'function' ? null : (async () => { try { const said = await window.oyakataList(${JSON.stringify(since)}); return typeof said === 'string' && said.length <= ${COMPUTER_LIST_TEXT_MAX} ? said : '' } catch { return '' } })()`
}

/** What opens a listed session's chat in its computer's page (#chat= there), or null for an ID that is not one. */
export const computerChatOpen = (id: string): string | null => (LIST_ID.test(id) ? `location.hash = ${JSON.stringify(`#chat=${id}`)}` : null)

// The scheme, the host and the port, then the computer's own ID where a relay stands between
// (several computers can be behind one address).
const ID = /^(https?)_([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)_(\d{1,5})(?:_([A-Za-z0-9_-]{8,64}))?$/
const LOOPBACK = ['localhost', '127.0.0.1']

/** The address a computer's page is at, or null for anything that is not an ID made here. */
export function otherComputerOrigin(id: unknown): string | null {
  const m = typeof id === 'string' ? ID.exec(id) : null
  if (!m) return null
  const [, scheme, host, port] = m as unknown as [string, string, string, string]
  // HTTP only for a page on this computer (a port carried here from the other one).
  if (scheme === 'http' && !LOOPBACK.includes(host)) return null
  try {
    const url = new URL(`${scheme}://${host}:${port}`)
    return url.hostname === host ? url.origin : null
  } catch {
    return null
  }
}

/**
 * The computer a pairing link leads to, or null when it is not one: `https://…/#pair=<code>`, or the
 * relay's. An address with anything more in it (a user name, a path, a query) is refused.
 */
export function readComputerLink(text: string): { id: string; origin: string; link: string } | null {
  const link = text.trim()
  if (!link || /\s/.test(link) || link.length > 2048) return null
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.username || url.password || url.pathname !== '/' || url.search) return null
  const invite = parseRelayInvite(link)
  if (invite ? !invite.code : !/^#pair=[A-Za-z0-9_-]{1,200}$/.test(url.hash)) return null
  const scheme = url.protocol.slice(0, -1)
  const id = `${scheme}_${url.hostname}_${url.port || (scheme === 'https' ? '443' : '80')}${invite ? `_${invite.pcId}` : ''}`
  const origin = otherComputerOrigin(id)
  return origin === url.origin ? { id, origin, link: url.href } : null
}

// What a load says when the computer, or the way to it, is not there for now: timed out, the network
// changed or gone, the connection closed, reset, refused, failed or not reached, no such name for now,
// nothing answered. A certificate that is not right is none of these: something else may be answering.
const AWAY = [-7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -137, -324]
/** Said by what stands before the computer (Tailscale, a relay) while the app there is closed. */
const AWAY_STATUS = [502, 503, 504]

/** Whether a computer's page that did not load may be loaded again by itself: at its own address, and only when it was not there. */
export function computerMayComeBack(id: string, url: string, { error, status }: { error?: number; status?: number }): boolean {
  if (!(error !== undefined && AWAY.includes(error)) && !(status !== undefined && AWAY_STATUS.includes(status))) return false
  return URL.canParse(url) && new URL(url).origin === otherComputerOrigin(id)
}

/** How long to wait before the next of those loads (ms), after `tries` of them: longer each time, and longer yet out of sight. */
export function computerRetryDelay(tries: number, shown: boolean): number {
  const [first, most] = shown ? [2_000, 30_000] : [15_000, 300_000]
  return Math.min(first * 2 ** Math.min(tries, 10), most)
}

/** A computer's own name as it may be shown, or empty. */
export function otherComputerName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, '').trim().slice(0, NAME_MAX) : ''
}

/** The host of a computer's address, its name until it has said one. */
export function otherComputerHost(id: string): string {
  const origin = otherComputerOrigin(id)
  return origin ? new URL(origin).host : ''
}

export function validOtherComputers(raw: unknown): OtherComputer[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: OtherComputer[] = []
  for (const x of raw) {
    const { id, name } = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (typeof id !== 'string' || !otherComputerOrigin(id) || out.some((c) => c.id === id)) continue
    out.push({ id, name: otherComputerName(name) || otherComputerHost(id) })
    if (out.length === READ_MAX) break
  }
  return out.length ? out : undefined
}
