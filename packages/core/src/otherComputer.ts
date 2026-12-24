// Another computer of the person's, opened in a tab: the page its Oyakata serves for a phone (see
// Settings → Phone there), reached at an address of its own. A computer is known by an ID made from
// that address alone, so the tab's storage can be tied to it and nothing else.

import type { AttentionSummary } from './status.ts'

import { parseRelayInvite } from './relay.ts'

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
