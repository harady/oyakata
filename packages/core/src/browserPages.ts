// Web pages open in the app's own browser, each as a tab of a pane (`web:<id>`, beside sessions and
// files). The state keeps each one's address and title, so a page is opened again where it was
// after a restart, or when a window let go of comes back.

import type { AppState, Workbench } from './index.ts'
import { newId } from './ids.ts'
import { OTHER_COMPUTERS_MAX, otherComputerHost, otherComputerName, otherComputerOrigin, readOtherComputerTitle } from './otherComputer.ts'
import { closeTab, panesOf, tabsOf, type LayoutNode } from './layout.ts'

export interface BrowserPage {
  id: string
  /** Where it is (http, https or a file), or empty for a new page with nothing loaded yet. */
  url: string
  title?: string
  /** The browser profile it uses (see BrowserProfile). Missing means the built-in one. */
  profile?: string
  /** Another computer's page, not one of the browser's: its ID (see otherComputer.ts). Its address is always that computer's. */
  computer?: string
  /** Its sound is off (the user muted its tab). */
  muted?: boolean
  /** Where the reader of a local PDF was (see PdfView). */
  pdfView?: PdfView
}

/**
 * Where a PDF was read: its page (from 1), its zoom as a percentage, and how far the page's top-left corner is out
 * of the view, in the page's own units at 100% (never negative). Kept with the page, so the PDF opens there again.
 */
export interface PdfView {
  page: number
  zoom: number
  x: number
  y: number
}

const WEB_TAB = 'web:'
/** A page's tab in a pane. A session's ID never starts so. */
export const webTabId = (pageId: string): string => `${WEB_TAB}${pageId}`
export const isWebTab = (id: string): boolean => id.startsWith(WEB_TAB)
export const webTabPage = (id: string): string => id.slice(WEB_TAB.length)

/** Recent pages to keep even before their tabs are placed. */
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
export function parseLocalHistory(raw: unknown, times: unknown): Pick<Workbench, 'recentLocalPages' | 'recentLocalPageTimes'> {
  if (!Array.isArray(raw)) return {}
  const pages = new Map<string, number>()
  for (const [i, entry] of raw.entries()) {
    const address = typeof entry === 'string' ? localHistoryAddress(entry) : null
    const time = Array.isArray(times) && times.length === raw.length ? times[i] : undefined
    if (address && !pages.has(address)) pages.set(address, Number.isSafeInteger(time) && time > 0 ? time : 0)
    if (pages.size === RECENT_LOCAL_PAGES_MAX) break
  }
  if (!pages.size) return {}
  const recentLocalPageTimes = [...pages.values()]
  return { recentLocalPages: [...pages.keys()], ...(recentLocalPageTimes.some(Boolean) ? { recentLocalPageTimes } : {}) }
}

export function parseRecentLocalPages(raw: unknown): string[] {
  return parseLocalHistory(raw, undefined).recentLocalPages ?? []
}

/** Remembers an address opened from a workbench's address field after it has loaded. */
export function rememberLocalBrowserPage(state: AppState, workbenchId: string, address: string, now = Date.now()): AppState {
  const page = localHistoryAddress(address)
  const workbench = state.workbenches.find((w) => w.id === workbenchId)
  if (!page || !workbench) return state
  const previous = workbench.recentLocalPages ?? []
  const recentLocalPages = [page, ...previous.filter((url) => url !== page)].slice(0, RECENT_LOCAL_PAGES_MAX)
  const recentLocalPageTimes = recentLocalPages.map((url, i) => i === 0 ? now : workbench.recentLocalPageTimes?.[previous.indexOf(url)] ?? 0)
  return { ...state, workbenches: state.workbenches.map((w) => w === workbench ? { ...w, recentLocalPages, recentLocalPageTimes } : w) }
}

export type BrowsingRange = 'hour' | 'day' | 'week' | 'all'

/** Remove address suggestions across workbenches. Older entries with no date are kept until All time. */
export function clearLocalHistory(state: AppState, range: BrowsingRange, now = Date.now()): AppState {
  const since = range === 'all' ? 0 : now - ({ hour: 1, day: 24, week: 168 }[range] * 3_600_000)
  const workbenches = state.workbenches.map((w) => {
    const { recentLocalPages, recentLocalPageTimes, ...rest } = w
    if (!recentLocalPages?.length) return w
    if (range === 'all') return rest
    const kept: string[] = []
    const times: number[] = []
    for (const [i, url] of recentLocalPages.entries()) {
      const time = recentLocalPageTimes?.[i] ?? 0
      if (time && time >= since && time <= now) continue
      kept.push(url)
      times.push(time)
    }
    if (kept.length === recentLocalPages.length) return w
    return kept.length ? { ...rest, recentLocalPages: kept, recentLocalPageTimes: times } : rest
  })
  return { ...state, workbenches }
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
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d{1,5})?([/?#]|$)/i.test(text) || /^[\w.-]+:\d{1,5}(\/|$)/.test(text)) return `http://${text}`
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

/** A local PDF's address (a page of the browser that is one). */
export const isLocalPdfAddress = (address: string): boolean => /^file:/i.test(address) && isPdfFile(address.split('#', 1)[0] ?? '')

const PDF_PAGE_MAX = 100_000
const PDF_ZOOM_MIN = 10
const PDF_ZOOM_MAX = 1000
const PDF_OFFSET_MAX = 1_000_000

/** A PDF's reading place as the reader reports it or saved state has it, or null when it is not one. */
export function parsePdfView(raw: unknown): PdfView | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
  const page = num(v.page)
  const zoom = num(v.zoom)
  const x = num(v.x)
  const y = num(v.y)
  if (page === null || zoom === null || x === null || y === null) return null
  if (!Number.isInteger(page) || page < 1 || page > PDF_PAGE_MAX) return null
  return {
    page,
    zoom: Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(zoom))),
    x: Math.min(PDF_OFFSET_MAX, Math.max(0, Math.round(x))),
    y: Math.min(PDF_OFFSET_MAX, Math.max(0, Math.round(y))),
  }
}

/** The address to load a local PDF at, where it was read (the reader's own open parameters), or the address as it is. */
export function pdfViewAddress(address: string, view: PdfView | undefined): string {
  const place = view && isLocalPdfAddress(address) ? parsePdfView(view) : null
  if (!place) return address
  return `${address.split('#', 1)[0]}#page=${place.page}&zoom=${place.zoom},${place.x},${place.y}`
}

function keepOpenPages(pages: BrowserPage[], workbenches: readonly Pick<Workbench, 'layout'>[]): BrowserPage[] {
  const cutoff = pages.length - BROWSER_PAGES_MAX
  if (cutoff <= 0) return pages
  const open = new Set(workbenches.flatMap((w) => webTabsIn(w.layout).map(webTabPage)))
  return pages.filter((p, i) => i >= cutoff || open.has(p.id))
}

/** Opens a page (`url` may be empty: a new page to type an address in). Its tab is the caller's to place. */
export function openBrowserPage(state: AppState, url: string, id: string = newId('w'), profile?: string): { state: AppState; page: BrowserPage } {
  const page: BrowserPage = { id, url: browserAddress(url) ?? '', ...(profile ? { profile } : {}) }
  const pages = keepOpenPages([...(state.browserPages ?? []), page], state.workbenches)
  return { state: { ...state, browserPages: pages }, page }
}

/** Opens another computer's page, and keeps the computer for next time. */
export function openComputerPage(state: AppState, computer: string, id: string = newId('w')): { state: AppState; page: BrowserPage } | null {
  const origin = otherComputerOrigin(computer)
  if (!origin) return null
  const known = state.settings?.otherComputers ?? []
  const entry = known.find((c) => c.id === computer) ?? { id: computer, name: otherComputerHost(computer) }
  const otherComputers = [entry, ...known.filter((c) => c.id !== computer)]
  const page: BrowserPage = { id, url: `${origin}/`, title: entry.name, computer }
  const pages = keepOpenPages([...(state.browserPages ?? []), page], state.workbenches)
  return { state: { ...state, settings: { ...state.settings, otherComputers }, browserPages: pages }, page }
}

/**
 * The computer to forget now that the list is too long: the one opened longest ago that has no tab.
 * It leaves the list as one the person forgets does (see forgetOtherComputer), once its key is gone.
 */
export function computerTooMany(state: AppState): string | undefined {
  const known = state.settings?.otherComputers ?? []
  if (known.length <= OTHER_COMPUTERS_MAX) return undefined
  return known.findLast((c) => !state.browserPages?.some((p) => p.computer === c.id))?.id
}

/**
 * The pages of other computers a window keeps loaded, to tell what waits there: those in a tab of
 * the workbench it shows, and those of the workbenches no window shows, which the first of the
 * windows keeps (by the workbenches' order). In the state's order whatever is shown: a page that
 * changes places among the others loads again.
 */
export function computerPagesKept(state: AppState, elsewhere: ReadonlySet<string>): BrowserPage[] {
  if (!state.browserPages?.some((p) => p.computer)) return []
  const own = state.activeWorkbenchId
  const first = state.workbenches.find((w) => w.id === own || elsewhere.has(w.id))?.id === own
  const kept = new Set(state.workbenches
    .filter((w) => w.id === own || (first && !elsewhere.has(w.id) && !w.asleep))
    .flatMap((w) => webTabsIn(w.layout).map(webTabPage)))
  return state.browserPages.filter((p) => p.computer && kept.has(p.id))
}

/** Closes a computer's tabs, in every workbench. */
export function closeComputerTabs(state: AppState, computer: string): AppState {
  const tabs = (state.browserPages ?? []).filter((p) => p.computer === computer).map((p) => webTabId(p.id))
  const workbenches = state.workbenches.map((w) => {
    let layout = w.layout
    for (const tab of tabs) for (const pane of panesOf(layout)) if (tabsOf(pane).includes(tab)) layout = closeTab(layout, pane.id, tab)
    return layout === w.layout ? w : { ...w, layout }
  })
  return forgetClosedPages({ ...state, workbenches })
}

/** Takes a computer off the list, and closes its tabs. What its page kept here is the main process's to remove, first. */
export function forgetOtherComputer(state: AppState, computer: string): AppState {
  const { otherComputers, ...settings } = state.settings ?? {}
  const left = (otherComputers ?? []).filter((c) => c.id !== computer)
  return closeComputerTabs({ ...state, settings: { ...settings, ...(left.length ? { otherComputers: left } : {}) } }, computer)
}

/** The name a computer's page gives as its title (an app too old to say one is titled with the app's name). */
function setComputerName(state: AppState, page: BrowserPage, title: string | undefined): AppState {
  const name = otherComputerName(readOtherComputerTitle(title ?? '').name)
  if (!name || name === page.title || name === 'Oyakata' || /^https?:\/\//i.test(name)) return state
  // A page that did not load is titled with its address.
  const host = otherComputerHost(page.computer!)
  if (name === host || name === host.split(':')[0]) return state
  return {
    ...state,
    browserPages: (state.browserPages ?? []).map((p) => (p.computer === page.computer ? { ...p, title: name } : p)),
    settings: { ...state.settings, otherComputers: (state.settings?.otherComputers ?? []).map((c) => (c.id === page.computer ? { ...c, name } : c)) },
  }
}

/** What a page shows now (it went somewhere, or its title changed). */
export function setBrowserPage(state: AppState, id: string, change: { url?: string; title?: string }): AppState {
  const pages = state.browserPages ?? []
  const at = pages.findIndex((p) => p.id === id)
  if (at < 0) return state
  const was = pages[at]!
  // The address of another computer never changes (and its pairing code is never kept).
  if (was.computer) return setComputerName(state, was, change.title)
  const url = change.url !== undefined ? (browserAddress(change.url) ?? was.url) : was.url
  const title = change.title !== undefined ? change.title.slice(0, 300) : was.title
  if (url === was.url && title === was.title) return state
  const next = [...pages]
  const { title: _old, pdfView, ...rest } = was
  // Another document has no place of the one before.
  const same = url.split('#', 1)[0] === was.url.split('#', 1)[0]
  next[at] = { ...rest, id, url, ...(title ? { title } : {}), ...(pdfView && same ? { pdfView } : {}) }
  return { ...state, browserPages: next }
}

/** A page moves to another browser profile (undefined: the built-in one). It loads its address again there. */
export function setBrowserPageProfile(state: AppState, id: string, profile: string | undefined): AppState {
  const pages = state.browserPages ?? []
  const at = pages.findIndex((p) => p.id === id)
  if (at < 0 || pages[at]!.computer || pages[at]!.profile === profile) return state
  const { profile: _was, ...rest } = pages[at]!
  const next = [...pages]
  next[at] = profile ? { ...rest, profile } : rest
  return { ...state, browserPages: next }
}

/** A local PDF's reading place changed (undefined: none to keep). */
export function setBrowserPageView(state: AppState, id: string, view: PdfView | undefined): AppState {
  const pages = state.browserPages ?? []
  const at = pages.findIndex((p) => p.id === id)
  if (at < 0) return state
  const was = pages[at]!
  const place = view && isLocalPdfAddress(was.url) ? parsePdfView(view) : null
  const old = was.pdfView
  if (place ? old && old.page === place.page && old.zoom === place.zoom && old.x === place.x && old.y === place.y : !old) return state
  const { pdfView: _was, ...rest } = was
  const next = [...pages]
  next[at] = place ? { ...rest, pdfView: place } : rest
  return { ...state, browserPages: next }
}

/** Turns a page's sound off or on. Kept with the page, so it stays as chosen when the page is loaded again (another window, a restart). */
export function setBrowserPageMuted(state: AppState, id: string, muted: boolean): AppState {
  const pages = state.browserPages ?? []
  const at = pages.findIndex((p) => p.id === id)
  if (at < 0 || (pages[at]!.muted === true) === muted) return state
  const { muted: _was, ...rest } = pages[at]!
  const next = [...pages]
  next[at] = muted ? { ...rest, muted } : rest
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

/** Pages as saved state has them, cleaned: what cannot be loaded is left out. */
export function parseBrowserPages(raw: unknown, workbenches: readonly Pick<Workbench, 'layout'>[] = []): BrowserPage[] {
  if (!Array.isArray(raw)) return []
  const out: BrowserPage[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const p = x as Record<string, unknown>
    const id = typeof p.id === 'string' && /^[\w-]{1,100}$/.test(p.id) ? p.id : ''
    if (!id) continue
    if (p.computer !== undefined) {
      const origin = otherComputerOrigin(p.computer)
      const computer = String(p.computer)
      if (origin) out.push({ id, url: `${origin}/`, title: otherComputerName(p.title) || otherComputerHost(computer), computer, ...(p.muted === true ? { muted: true } : {}) })
      continue
    }
    const url = typeof p.url === 'string' ? (browserAddress(p.url) ?? '') : ''
    const title = typeof p.title === 'string' ? p.title.slice(0, 300) : ''
    const profile = typeof p.profile === 'string' && /^[a-z0-9]{3,12}$/.test(p.profile) ? p.profile : ''
    const pdfView = isLocalPdfAddress(url) ? parsePdfView(p.pdfView) : null
    out.push({ id, url, ...(title ? { title } : {}), ...(profile ? { profile } : {}), ...(p.muted === true ? { muted: true } : {}), ...(pdfView ? { pdfView } : {}) })
  }
  return keepOpenPages(out, workbenches)
}

/** The pages' tabs in a layout, in order. */
export function webTabsIn(node: LayoutNode): string[] {
  return panesOf(node).flatMap(tabsOf).filter(isWebTab)
}
