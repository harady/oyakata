// A page of the app's browser with something unsaved says so as it is left (its `beforeunload`).
// With no one to answer, the page simply stays: a link, Reload or an address does nothing, and closing
// the tab does not ask at all. Here the person is asked, as any browser asks.
//
// The answer cannot be waited for while the page is being left, so the page stays first, the window
// asks, and on a yes what was asked for is done again. Closing a tab or quitting puts the page's own
// question to it beforehand (see pagesWithDrafts).

import { webContents, type WebContents, type WebFrameMain } from 'electron'
import { leavingPageName } from '../shared/leavingPage'

/** The world browserMemory.ts watches edits in: the page's scripts do not reach it. */
const WORLD = 1001
/** What the page last set out to do, kept so that it can be done again. */
const WATCH = `(() => {
  if (window.goAgain !== undefined || !window.navigation) return
  window.goAgain = null
  navigation.addEventListener('navigate', (e) => {
    if (e.destination.sameDocument || e.downloadRequest != null) return
    const { url, key } = e.destination
    const from = e.sourceElement
    const run = e.formData
      ? () => { if (from instanceof HTMLFormElement) from.requestSubmit(); else if (from) from.click() }
      : e.navigationType === 'reload' ? () => location.reload()
      : e.navigationType === 'traverse' ? () => navigation.traverseTo(key)
      : e.navigationType === 'replace' ? () => location.replace(url)
      : () => location.assign(url)
    window.goAgain = { run, at: Date.now() }
  })
})()`
/** Run as the page is stopped from leaving: what it set out to do long ago is not what was stopped. */
const FORGET_OLD = 'if (window.goAgain && Date.now() - window.goAgain.at > 10_000) window.goAgain = null'
const AGAIN = `(() => {
  const again = window.goAgain
  window.goAgain = null
  if (again) again.run()
})()`

/** Asks a document its own question, as leaving it would: whether something in it says to stay. */
const HOLDS = `(() => {
  const e = document.createEvent('BeforeUnloadEvent')
  e.initEvent('beforeunload', false, true)
  window.dispatchEvent(e)
  return e.defaultPrevented || (typeof e.returnValue === 'string' && e.returnValue !== '')
})()`
/** One that does not answer in this time (stuck, or slow) is asked about: it may hold something, and the person can still close it. */
const HOLDS_WAIT_MS = 1_000

interface Leaving {
  /** The person pressed something in this document. A page never touched has nothing of theirs. */
  used: boolean
  /** They did since the last question: a page that tries to leave again and again asks once. */
  usedSinceAsked: boolean
  /** Until when it may be left: the person said so. */
  agreedUntil: number
  /** An agent's call is under way, which is told instead of the person. */
  agent: (() => void) | null
}
const pages = new WeakMap<WebContents, Leaving>()

/** Watches a page of the browser; `ask` puts the question to the window. */
export function watchPageLeaving(guest: WebContents, ask: (byPerson: boolean) => void): void {
  const state: Leaving = { used: false, usedSinceAsked: false, agreedUntil: 0, agent: null }
  pages.set(guest, state)
  guest.on('input-event', (_event, input) => {
    if (input.type !== 'mouseDown' && input.type !== 'rawKeyDown' && input.type !== 'keyDown' && input.type !== 'touchStart') return
    state.used = state.usedSinceAsked = true
    // What comes next is the person's doing, though a call of an agent may not have ended (a load without end).
    state.agent = null
  })
  guest.on('did-navigate', () => {
    state.used = state.usedSinceAsked = false
    state.agreedUntil = 0
  })
  guest.on('dom-ready', () => {
    void guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: WATCH }]).catch(() => {})
  })
  guest.on('will-prevent-unload', (event) => {
    if (Date.now() < state.agreedUntil) return event.preventDefault()
    if (state.agent) return state.agent()
    void guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: FORGET_OLD }]).catch(() => {})
    ask(state.usedSinceAsked)
    state.usedSinceAsked = false
  })
}

function guestOf(owner: WebContents, id: unknown): WebContents | null {
  const guest = typeof id === 'number' && Number.isSafeInteger(id) ? webContents.fromId(id) : undefined
  return guest && !guest.isDestroyed() && guest.hostWebContents === owner && pages.has(guest) ? guest : null
}

/** The person said to leave the page. `again`: what the page itself set out to do is done now. */
export async function leavePage(owner: WebContents, id: unknown, again: unknown): Promise<void> {
  const guest = guestOf(owner, id)
  if (!guest) return
  pages.get(guest)!.agreedUntil = Date.now() + 5_000
  if (again === true) await guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: AGAIN }], true).catch(() => {})
}

/** An agent's call is under way on a page: `held` settles when the page stayed for something unsaved. */
export function agentLeaves(guest: WebContents): { held: Promise<true>; done: () => void } {
  const state = pages.get(guest)
  let tell = () => {}
  const held = new Promise<true>((resolve) => { tell = () => resolve(true) })
  if (state) state.agent = tell
  return { held, done: () => { if (state?.agent === tell) state.agent = null } }
}

async function holdsDraft(guest: WebContents): Promise<boolean> {
  if (!pages.get(guest)?.used || guest.isCrashed()) return false
  const ask = (frame: WebFrameMain) => frame.executeJavaScript(HOLDS).then((held) => held === true, () => false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<true>((resolve) => { timer = setTimeout(() => resolve(true), HOLDS_WAIT_MS) })
  try {
    return await Promise.race([Promise.all(guest.mainFrame.framesInSubtree.map(ask)).then((all) => all.includes(true)), late])
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function named(guests: WebContents[]): Promise<string[]> {
  const held = await Promise.all(guests.map(holdsDraft))
  return [...new Set(guests.flatMap((guest, i) => (held[i] && !guest.isDestroyed() ? [leavingPageName(guest.getURL())] : [])))]
}

/** Of a window's pages about to be closed, the names of those that hold something unsaved. */
export function pagesWithDrafts(owner: WebContents, ids: unknown): Promise<string[]> {
  return named((Array.isArray(ids) ? ids : []).flatMap((id) => guestOf(owner, id) ?? []))
}

/** The same of every page open, as the app quits; null when none was touched, so there is nothing to wait for. */
export function allPagesWithDrafts(): Promise<string[]> | null {
  const used = webContents.getAllWebContents().filter((guest) => !guest.isDestroyed() && pages.get(guest)?.used)
  return used.length ? named(used) : null
}
