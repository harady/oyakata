// Web pages open in the app's own browser, each as a tab of a pane (`web:<id>`, beside sessions and
// files). The state keeps each one's address and title, so a page is opened again where it was
// after a restart, or when a window let go of comes back.

import type { AppState } from './index.ts'
import { newId } from './ids.ts'
import { panesOf, tabsOf, type LayoutNode } from './layout.ts'

export interface BrowserPage {
  id: string
  /** Where it is (http, https or a file), or empty for a new page with nothing loaded yet. */
  url: string
  title?: string
}

const WEB_TAB = 'web:'
/** A page's tab in a pane. A session's ID never starts so. */
export const webTabId = (pageId: string): string => `${WEB_TAB}${pageId}`
export const isWebTab = (id: string): boolean => id.startsWith(WEB_TAB)
export const webTabPage = (id: string): string => id.slice(WEB_TAB.length)

/** Pages kept at most. */
export const BROWSER_PAGES_MAX = 100
const RECENT_LOCAL_PAGES_MAX = 20

/** Parses an HTTP address on this computer. */
export function loopbackHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null
    return url
  } catch {
    return null
  }
}

/** A history address contains only a loopback web origin and its path. */
function localHistoryAddress(raw: string): string | null {
  const url = loopbackHttpUrl(raw)
  if (!url) return null
  const address = url.origin + url.pathname
  return address.length <= 2048 ? address : null
}

/** Cleans a workbench's saved history and keeps its most recent distinct addresses. */
export function parseRecentLocalPages(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const pages = new Set<string>()
  for (const entry of raw) {
    const address = typeof entry === 'string' ? localHistoryAddress(entry) : null
    if (address) pages.add(address)
    if (pages.size === RECENT_LOCAL_PAGES_MAX) break
  }
  return [...pages]
}

/** Remembers an address opened from a workbench's address field after it has loaded. */
export function rememberLocalBrowserPage(state: AppState, workbenchId: string, address: string): AppState {
  const page = localHistoryAddress(address)
  const workbench = state.workbenches.find((w) => w.id === workbenchId)
  if (!page || !workbench || workbench.recentLocalPages?.[0] === page) return state
  const recentLocalPages = [page, ...(workbench.recentLocalPages ?? []).filter((url) => url !== page)].slice(0, RECENT_LOCAL_PAGES_MAX)
  return { ...state, workbenches: state.workbenches.map((w) => w === workbench ? { ...w, recentLocalPages } : w) }
}

/**
 * What the address bar (or a link) is taken to mean, as an address to load: http(s) and file
 * addresses as they are; a host with a port, or localhost, on http; a host name on https. Null for
 * anything else (another kind of address, words), which is never loaded.
 */
export function browserAddress(input: string): string | null {
  const text = input.trim()
  if (!text || /\s/.test(text)) return null
  if (/^https?:\/\/[^/\s]/i.test(text)) return text
  if (/^file:\/\/\//i.test(text)) return text
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d{1,5})?(\/|$)/i.test(text) || /^[\w.-]+:\d{1,5}(\/|$)/.test(text)) return `http://${text}`
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(text)) return `https://${text}`
  return null
}

/** Resolves an address-bar submission. A leading question mark explicitly searches the web. */
export function browserAddressOrSearch(input: string): string | null {
  const text = input.trim()
  const forceSearch = text.startsWith('?')
  if (!forceSearch) {
    const address = browserAddress(text)
    if (address) return address
    // Leave incomplete addresses, other schemes and paths in the field for correction.
    if (/^[a-z][a-z0-9+.-]*:|[/\\]/i.test(text)) return null
  }
  const query = (forceSearch ? text.slice(1) : text).trim()
  return query ? `https://www.google.com/search?${new URLSearchParams({ q: query })}` : null
}

/** Prefers exact substrings, then matches letters in order. Only local history is searched. */
export function matchLocalBrowserPages(pages: readonly string[], input: string): string[] {
  const query = input.trim().toLowerCase()
  const exact: string[] = []
  const approximate: string[] = []
  for (const page of pages) {
    const address = page.toLowerCase()
    if (address.includes(query)) {
      exact.push(page)
      continue
    }
    let from = 0
    for (const letter of query) {
      from = address.indexOf(letter, from) + 1
      if (from === 0) break
    }
    if (from) approximate.push(page)
  }
  return [...exact, ...approximate]
}

/** Compares the full address, including query and fragment, after normal URL normalization. */
export function matchingWebAddress(candidate: string, address: URL): boolean {
  return URL.canParse(candidate) && new URL(candidate).href === address.href
}

/** A file's address, from its path on this computer (Windows or POSIX). */
export function fileAddress(path: string): string {
  const unified = path.replace(/\\/g, '/')
  const rooted = unified.startsWith('/') ? unified : `/${unified}`
  return `file://${rooted.split('/').map((part, i) => (i === 1 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part))).join('/')}`
}

export const isPdfFile = (path: string): boolean => /\.pdf$/i.test(path)

/** Opens a page (`url` may be empty: a new page to type an address in). Its tab is the caller's to place. */
export function openBrowserPage(state: AppState, url: string, id: string = newId('w')): { state: AppState; page: BrowserPage } {
  const page: BrowserPage = { id, url: browserAddress(url) ?? '' }
  const pages = [...(state.browserPages ?? []), page].slice(-BROWSER_PAGES_MAX)
  return { state: { ...state, browserPages: pages }, page }
}

/** What a page shows now (it went somewhere, or its title changed). */
export function setBrowserPage(state: AppState, id: string, change: { url?: string; title?: string }): AppState {
  const pages = state.browserPages ?? []
  const at = pages.findIndex((p) => p.id === id)
  if (at < 0) return state
  const was = pages[at]!
  const url = change.url !== undefined ? (browserAddress(change.url) ?? was.url) : was.url
  const title = change.title !== undefined ? change.title.slice(0, 300) : was.title
  if (url === was.url && title === was.title) return state
  const next = [...pages]
  next[at] = { id, url, ...(title ? { title } : {}) }
  return { ...state, browserPages: next }
}

/** The pages whose tab is in none of the layouts are let go (a tab closed, a pane closed), and their notes for an agent. */
export function forgetClosedPages(state: AppState): AppState {
  const pages = state.browserPages ?? []
  if (!pages.length) return state
  const open = new Set(state.workbenches.flatMap((w) => panesOf(w.layout).flatMap(tabsOf)).filter(isWebTab).map(webTabPage))
  const kept = pages.filter((p) => open.has(p.id))
  if (kept.length === pages.length) return state
  const { browserPages: _gone, pageNotes, ...rest } = state
  const notes = (pageNotes ?? []).filter((n) => open.has(n.pageId))
  return { ...rest, ...(kept.length ? { browserPages: kept } : {}), ...(notes.length ? { pageNotes: notes } : {}) }
}

/** The most addresses kept of pages closed, to open again. */
export const CLOSED_PAGES_MAX = 20

/**
 * The pages that were in `before` and are no longer in `after` (their tab was closed): the
 * addresses to open again, oldest first. A page with nothing loaded is not worth opening again.
 */
export function closedBrowserPages(before: readonly BrowserPage[] | undefined, after: readonly BrowserPage[] | undefined): string[] {
  const kept = new Set((after ?? []).map((p) => p.id))
  return (before ?? []).filter((p) => !kept.has(p.id) && p.url && p.url !== 'about:blank').map((p) => p.url)
}

/** The addresses closed, with `closed` added at the end: none twice, at most CLOSED_PAGES_MAX. */
export function rememberClosedPages(list: readonly string[], closed: readonly string[]): string[] {
  const added = closed.filter((url, i) => closed.lastIndexOf(url) === i)
  return [...list.filter((url) => !added.includes(url)), ...added].slice(-CLOSED_PAGES_MAX)
}

/** Pages as saved state has them, cleaned: what cannot be loaded is left out. */
export function parseBrowserPages(raw: unknown): BrowserPage[] {
  if (!Array.isArray(raw)) return []
  const out: BrowserPage[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const p = x as Record<string, unknown>
    const id = typeof p.id === 'string' && /^[\w-]{1,100}$/.test(p.id) ? p.id : ''
    if (!id) continue
    const url = typeof p.url === 'string' ? (browserAddress(p.url) ?? '') : ''
    const title = typeof p.title === 'string' ? p.title.slice(0, 300) : ''
    out.push({ id, url, ...(title ? { title } : {}) })
  }
  return out.slice(-BROWSER_PAGES_MAX)
}

/** The pages' tabs in a layout, in order. */
export function webTabsIn(node: LayoutNode): string[] {
  return panesOf(node).flatMap(tabsOf).filter(isWebTab)
}
