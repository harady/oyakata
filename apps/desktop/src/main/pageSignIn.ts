// A site of the app's browser that asks for a user name and a password itself (HTTP authentication, such as
// Basic). With no one to answer, Chromium gives up at once and the page says 401. Here the person is asked,
// over the page and never in it, by a panel that names the site.
//
// What they type goes to the site that asked and nowhere else: it is neither kept nor logged here. Chromium
// remembers it for the pages of the same browser profile until the app quits, as any browser does. An agent
// working in the tab is told that the person is asked, and has no way to answer.

import { webContents, type WebContents } from 'electron'
import type { PageSignIn } from '../shared/api/browser'

interface Ask extends PageSignIn {
  /** The page itself is waited for, not something it loads. */
  page: boolean
  /** Several parts of one page may ask at once: they are answered together. */
  answers: ((username?: string, password?: string) => void)[]
}

interface Guest {
  asks: Ask[]
  /** Where the tab is on its way to; 'first' for a new one, whose first load may begin before it is watched. */
  going: string | null
  /** Sites the person did not answer for this page: what else it loads from there does not ask again. */
  refused: Set<string>
  tell: (ask: PageSignIn | null) => void
  told: number | null
  /** Told of each question as it comes: an agent's call under way. */
  waiting: Set<(site: string) => void>
}

const guests = new WeakMap<WebContents, Guest>()
let last = 0

const bare = (host: string): string => host.replace(/^\[|\]$/g, '').toLowerCase()
const onThisComputer = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d+){3}$/.test(host)

/** An address as it is asked for: what comes after # stays here, and so does a name before the site. */
function asked(address: string): string {
  if (!URL.canParse(address)) return address
  const url = new URL(address)
  url.hash = url.username = url.password = ''
  return url.href
}

/**
 * The site that asks, or null when it is not to be asked for: the name shown is always that of the one
 * the password goes to, and a page cannot have a password asked for in the name of another site.
 */
function siteAsking(address: string, auth: { host: string; port: number }, page: boolean, shown: string): URL | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (bare(url.hostname) !== bare(auth.host) || Number(url.port || (url.protocol === 'https:' ? 443 : 80)) !== auth.port) return null
  return page || shown === url.origin ? url : null
}

/** Watches a page of the browser; `tell` shows the panel, or takes it down. */
export function watchPageSignIn(guest: WebContents, tell: (ask: PageSignIn | null) => void): void {
  const state: Guest = { asks: [], going: 'first', refused: new Set(), tell, told: null, waiting: new Set() }
  guests.set(guest, state)
  guest.on('login', (event, details, auth, answer) => {
    // A proxy is answered from the environment, if at all (see index.ts).
    if (auth.isProxy || event.defaultPrevented) return
    // A frame's page is asked for in the same way: only the address the tab itself goes to is its page.
    const page = details.isRequestForNavigation && (state.going === 'first' ? !guest.getURL() : state.going === asked(details.url))
    const url = siteAsking(details.url, auth, page, guest.mainFrame.origin)
    if (!url || (!page && state.refused.has(url.origin))) return
    event.preventDefault()
    const same = state.asks.find((a) => a.site === url.host && a.page === page)
    if (same) return void same.answers.push(answer)
    state.asks.push({ id: ++last, site: url.host, origin: url.origin, secure: url.protocol === 'https:' || onThisComputer(bare(url.hostname)), again: !details.firstAuthAttempt, page, answers: [answer] })
    show(state)
    for (const told of [...state.waiting]) told(url.host)
  })
  guest.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    state.going = asked(details.url)
    state.refused.clear()
    drop(state, () => true)
  })
  guest.on('did-redirect-navigation', (details) => {
    if (details.isMainFrame) state.going = asked(details.url)
  })
  guest.on('did-navigate', () => { state.going = null })
  // Stopped while it waited.
  guest.on('did-stop-loading', () => {
    if (guest.getURL()) state.going = null
    drop(state, (a) => a.page)
  })
  guest.once('destroyed', () => drop(state, () => true))
}

/** Shows the first question, or takes the panel down when there is none. */
function show(state: Guest): void {
  const ask = state.asks[0]
  if ((ask?.id ?? null) === state.told) return
  state.told = ask?.id ?? null
  state.tell(ask ? { id: ask.id, site: ask.site, origin: ask.origin, secure: ask.secure, again: ask.again } : null)
}

function drop(state: Guest, which: (ask: Ask) => boolean): void {
  const gone = state.asks.filter(which)
  if (!gone.length) return
  state.asks = state.asks.filter((a) => !gone.includes(a))
  for (const ask of gone) for (const answer of ask.answers) answer()
  show(state)
}

/** The person's answer; without a name and a password, the page goes on without them. */
export function answerPageSignIn(owner: WebContents, guestId: unknown, id: unknown, username: unknown, password: unknown): void {
  const guest = typeof guestId === 'number' && Number.isSafeInteger(guestId) ? webContents.fromId(guestId) : undefined
  const state = guest && !guest.isDestroyed() && guest.hostWebContents === owner ? guests.get(guest) : undefined
  const ask = state?.asks.find((a) => a.id === id)
  if (!state || !ask) return
  if (typeof username !== 'string' || typeof password !== 'string') {
    if (!ask.page) state.refused.add(ask.origin)
    return drop(state, (a) => a === ask)
  }
  state.asks = state.asks.filter((a) => a !== ask)
  for (const answer of ask.answers) answer(username, password)
  show(state)
}

/** The site a page waits for the person to sign in to, or null. */
export const signInWaits = (guest: WebContents): string | null => guests.get(guest)?.asks[0]?.site ?? null

/** For an agent's call on a page: `asked` settles with the site when the person is asked meanwhile. */
export function signInAsked(guest: WebContents): { asked: Promise<string>; done: () => void } {
  const state = guests.get(guest)
  let told = (_site: string) => {}
  const asked = new Promise<string>((resolve) => { told = resolve })
  state?.waiting.add(told)
  return { asked, done: () => { state?.waiting.delete(told) } }
}
