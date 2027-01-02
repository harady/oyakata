// The app's own browser: web pages as tabs of panes, beside sessions and files.
//
// Every page of the window lives in one layer over the window (BrowserLayer), each in a <webview>
// that is made once and never moved in the page: a pane showing a page's tab holds only its place
// (BrowserSlot), and the page is laid over that place. So switching tabs, splitting a pane or
// moving a tab never loads a page again, and the app's menus and dialogs still show above it. A
// hidden page stays live until closed or released by Memory Saver, or until another workbench is
// shown while it holds nothing the person would lose. What a page
// may do is kept apart from the app by the main process (main/browser.ts).

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { BROWSER_ZOOM_STEPS, browserAddressOrSearch, computerMayComeBack, computerRetryDelay, DEFAULT_BROWSER_IDLE_HOURS, isLocalPdfAddress, isPdfFile, matchLocalBrowserPages, pdfViewAddress, readOtherComputerTitle, type AttentionSummary, type BrowserPage, type BrowserProfile, type PdfView } from '@oyakata/core'
import { followPreviewStart } from './previewRetry'
import { browserOrigin } from '../../shared/browserOrigin'
import { browserIdleDelay, type BrowserPosition } from '../../shared/browserMemory'
import { ChipMenu, MenuItem, MenuList, menuKeys } from './agents'
import { BrowserDownloads } from './browserDownloads'
import { BrowserSiteDataDialog } from './browserSiteData'
import { browserPartition } from '../../shared/browserProfile'
import { COMPUTER_TAB_AGENT, computerPartition } from '../../shared/otherComputer'
import { leavingPageName } from '../../shared/leavingPage'
import { t } from './i18n'
import { CANCEL_PICK_SCRIPT, PICK_SCRIPT, type PickResult } from './pagePick'
import { createListeners } from './listeners'
import { followSignIns, PageSignInPanel, signInListeners, signInOf } from './pageSignIn'
import { useForAWhile } from './forAWhile'
import { loadJson, saveJson } from './storage'
import { moveFocusArea } from './focusAreas'
import { isPaneMove } from '../../shared/api/browser'
import { computerListStale, followComputerList, forgetComputerList } from './computerList'

/** What the app needs of a <webview> element. */
interface WebviewElement extends HTMLElement {
  src: string
  loadURL(url: string): Promise<void>
  getURL(): string
  getTitle(): string
  setUserAgent(agent: string): void
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  reloadIgnoringCache(): void
  stop(): void
  openDevTools(): void
  isLoading(): boolean
  executeJavaScript(code: string): Promise<unknown>
  getWebContentsId(): number
  findInPage(text: string, options: { forward: boolean; findNext: boolean }): number
  stopFindInPage(action: 'clearSelection'): void
  setZoomFactor(factor: number): void
  getZoomFactor(): number
  setAudioMuted(muted: boolean): void
}

/**
 * Lets the user pick a part of a page (see pagePick.ts): what it is, and the contents ID its
 * picture is taken from; null when nothing was picked (Esc, the page went, or it is not loaded).
 */
export async function pickOnPage(pageId: string): Promise<{ picked: PickResult; webContentsId: number } | null> {
  const view = views.get(pageId)
  if (!view || !ready.has(pageId)) return null
  view.focus()
  const picked = (await view.executeJavaScript(PICK_SCRIPT).catch(() => null)) as PickResult | null
  if (!picked || views.get(pageId) !== view) return null
  return { picked, webContentsId: view.getWebContentsId() }
}

/**
 * A page shown and loaded, to draw on: where its view is in the window, its address, and the
 * contents ID its picture is taken from; null when it is not.
 */
export function shownPageView(pageId: string): { rect: DOMRect; url: string; webContentsId: number } | null {
  const view = views.get(pageId)
  if (!view || !ready.has(pageId)) return null
  const rect = view.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  return { rect, url: view.getURL(), webContentsId: view.getWebContentsId() }
}

/** Runs a script in a page shown and loaded; what it gives, or undefined when there is no such page (or it failed). */
export async function runInPage(pageId: string, code: string): Promise<unknown> {
  const view = views.get(pageId)
  if (!view || !ready.has(pageId)) return undefined
  return view.executeJavaScript(code).catch(() => undefined)
}

const documentListeners = new Set<(pageId: string) => void>()
/** Told when a page loads another document (an address, a reload): what was done in the old one is gone. */
export function onPageDocumentChange(fn: (pageId: string) => void): void {
  documentListeners.add(fn)
}

/** Stops a pick under way on a page. */
export function cancelPickOnPage(pageId: string): void {
  void views.get(pageId)?.executeJavaScript(CANCEL_PICK_SCRIPT).catch(() => {})
}

/** Where a page is and what it can do now, for its bar. */
export interface PageNav {
  guestId?: number
  url: string
  title: string
  loading: boolean
  canBack: boolean
  canForward: boolean
}

const views = new Map<string, WebviewElement>()
const ready = new Set<string>()
// An address can be confirmed before its webview is ready to load it.
const pendingAddressLoads = new Map<string, (view: WebviewElement) => void>()
/** The pairing link another computer's page is to load, by page: in memory only, until its document is there. */
const computerLinks = new Map<string, string>()
/** How often each was given one: its page is made again for each. */
const computerLoads = new Map<string, number>()
const computerListeners = createListeners()
const navs = new Map<string, PageNav>()
const listeners = createListeners()
const changed = listeners.tell
const NO_NAV: PageNav = { url: '', title: '', loading: false, canBack: false, canForward: false }
/** Each page's guest from its first document on: a page can make sound, and be muted, long before it is ready. */
const attached = new Map<string, number>()
/** The guests making sound now. The main process tells of each that stops, or goes. */
const audibleGuests = new Set<number>()
type ViewportSize = { width: number; height?: number }
const viewportSizes = new Map<string, ViewportSize>()
const viewportListeners = createListeners()

function useViewportSize(pageId: string): ViewportSize | undefined {
  return useSyncExternalStore(viewportListeners.subscribe, () => viewportSizes.get(pageId))
}

function setViewportSize(pageId: string, size: ViewportSize | undefined): void {
  if (size === undefined) viewportSizes.delete(pageId)
  else viewportSizes.set(pageId, size)
  viewportListeners.tell()
}

const viewportPresets = [
  { label: 'Mobile S', width: 320 },
  { label: 'Mobile M', width: 375 },
  { label: 'Mobile L', width: 425 },
  { label: 'Tablet', width: 768 },
  { label: 'Laptop', width: 1024 },
  { label: 'Laptop L', width: 1440 },
  { label: 'Desktop', width: 1920 },
] as const

// Sites whose wide pages are shrunk to the width of the pane (remembered by site).
const SHRINK_KEY = 'oyakata.browser.shrinkSites'
const MAX_SHRINK_SITES = 200
const shrinkSites = new Set<string>(
  Array.isArray(loadJson(SHRINK_KEY)) ? (loadJson(SHRINK_KEY) as unknown[]).filter((s): s is string => typeof s === 'string') : [],
)
const shrinkListeners = createListeners()

function useShrinks(origin: string | null): boolean {
  return useSyncExternalStore(shrinkListeners.subscribe, () => origin !== null && shrinkSites.has(origin))
}

function setShrinks(origin: string, on: boolean): void {
  if (on) {
    shrinkSites.delete(origin)
    shrinkSites.add(origin)
    // The oldest are let go of, so the record stays small.
    while (shrinkSites.size > MAX_SHRINK_SITES) shrinkSites.delete(shrinkSites.values().next().value as string)
  } else shrinkSites.delete(origin)
  saveJson(SHRINK_KEY, [...shrinkSites])
  shrinkListeners.tell()
}

// Pages step through BROWSER_ZOOM_STEPS (Ctrl with =, - and 0, and Ctrl with the wheel). Each keeps its own zoom
// once it differs from the one pages start at (a setting).
let defaultZoom = 1
const userZooms = new Map<string, number>()
// What a page was shrunk to by "Shrink wide pages to fit" (the zoom it has is this times its own zoom).
const fitFactors = new Map<string, number>()
const zoomListeners = createListeners()

function ownZoom(pageId: string): number {
  return userZooms.get(pageId) ?? defaultZoom
}

function keepZoom(pageId: string, zoom: number): void {
  if (zoom === defaultZoom) userZooms.delete(pageId)
  else userZooms.set(pageId, zoom)
}

function useUserZoom(pageId: string): number {
  return useSyncExternalStore(zoomListeners.subscribe, () => ownZoom(pageId))
}

function useDefaultZoom(): number {
  return useSyncExternalStore(zoomListeners.subscribe, () => defaultZoom)
}

function zoomOf(pageId: string): number {
  return (fitFactors.get(pageId) ?? 1) * ownZoom(pageId)
}

/** The pages shown now that have the engine's zoom of this one (the same host and profile), this one first. */
function zoomSiblings(pageId: string): string[] {
  const host = zoomHost(pageId)
  if (host === null) return [pageId]
  const partition = views.get(pageId)?.getAttribute('partition')
  return [pageId, ...[...views].filter(([id, view]) => id !== pageId && ready.has(id) && zoomHost(id) === host &&
    view.getAttribute('partition') === partition && shownPageView(id) !== null).map(([id]) => id)]
}

/**
 * Gives a shrunk page its zoom. The engine has one zoom for the pages of a host shown together, so it is the
 * smallest shrink among them, times the page's own zoom (which they share): none is then wider than its pane,
 * and each that works it out comes to the same zoom, so they do not undo each other. Not set again when it is so.
 */
function applyFit(pageId: string): void {
  const view = views.get(pageId)
  if (!view) return
  const fit = Math.min(...zoomSiblings(pageId).map((id) => fitFactors.get(id) ?? 1))
  const zoom = fit * ownZoom(pageId)
  if (Math.abs(view.getZoomFactor() - zoom) > 0.0005) view.setZoomFactor(zoom)
}

/**
 * A page of a host left the pages shown (hidden, closed or gone to another site): the pages of that host still
 * shown go back to the zoom they need without it (a page that needs no shrink, to its own zoom).
 */
function refitAfterLeaving(host: string | null, partition: string | null | undefined): void {
  if (host === null) return
  setTimeout(() => {
    for (const [id, view] of views) {
      if (!ready.has(id) || zoomHost(id) !== host || view.getAttribute('partition') !== partition || !shownPageView(id)) continue
      applyFit(id)
    }
  })
}

/**
 * The engine shares one zoom per host name and profile, so a page of the same host shown beside this one is zoomed with
 * it: its own zoom follows, so that the zoom it shows is the zoom it has. (Pages of another profile do not share it.)
 */
function zoomHost(pageId: string): string | null {
  try {
    return new URL(navs.get(pageId)?.url ?? '').hostname || null
  } catch {
    return null
  }
}

function followZoom(pageId: string, zoom: number): void {
  // The engine keeps the zoom by host name, so the port does not tell two pages apart.
  const host = zoomHost(pageId)
  const partition = views.get(pageId)?.getAttribute('partition')
  if (host === null) return
  for (const [id, view] of views) {
    if (id === pageId || !ready.has(id) || zoomHost(id) !== host || view.getAttribute('partition') !== partition || !shownPageView(id)) continue
    keepZoom(id, zoom)
    // A shrink is measured at a zoom of 1, so it stays while the shrink is on for the page.
    const origin = browserOrigin(navs.get(id)?.url ?? '')
    if (origin === null || !shrinkSites.has(origin)) fitFactors.delete(id)
  }
  zoomListeners.tell()
}

/** Steps this page's own zoom (null: back to the zoom pages start at). */
export function stepPageZoom(pageId: string, step: 1 | -1 | null): void {
  const view = views.get(pageId)
  if (!view || !ready.has(pageId)) return
  const now = ownZoom(pageId)
  let next = defaultZoom
  if (step === 1) next = BROWSER_ZOOM_STEPS.find((z) => z > now + 0.004) ?? 5
  else if (step === -1) next = [...BROWSER_ZOOM_STEPS].reverse().find((z) => z < now - 0.004) ?? 0.25
  keepZoom(pageId, next)
  const origin = browserOrigin(navs.get(pageId)?.url ?? '')
  followZoom(pageId, next)
  zoomListeners.tell()
  if (origin !== null && shrinkSites.has(origin)) void fitPageWidth(view, true, pageId)
  else {
    fitFactors.delete(pageId)
    view.setZoomFactor(next)
  }
}

/** The smallest a page is shrunk to: below this the text is too small to read anyway. */
const MIN_SHRINK = 0.25

const fitRuns = new WeakMap<WebviewElement, number>()
// Pages that share the engine's zoom (one host and profile) are measured one at a time: measuring sets that zoom
// to 1, and a page measured meanwhile would take its zoomed width for its own. One that does not answer holds the
// next only so long.
const fitTurns = new Map<string, Promise<void>>()
const FIT_TURN_WAIT_MS = 3000

/** Shrinks the page in `view` to the width of its pane when it is wider (1 when it fits or `on` is off). */
async function fitPageWidth(view: WebviewElement, on: boolean, pageId: string): Promise<void> {
  const run = (fitRuns.get(view) ?? 0) + 1
  fitRuns.set(view, run)
  const stale = () => fitRuns.get(view) !== run
  const host = zoomHost(pageId)
  if (host === null) return fitPageWidthNow(view, on, pageId, stale)
  const key = `${view.getAttribute('partition') ?? ''} ${host}`
  const before = fitTurns.get(key) ?? Promise.resolve()
  const mine = Promise.race([before, new Promise<void>((resolve) => setTimeout(resolve, FIT_TURN_WAIT_MS))])
    .then(() => (stale() ? undefined : fitPageWidthNow(view, on, pageId, stale)))
  const turn = mine.catch(() => undefined)
  fitTurns.set(key, turn)
  try {
    await mine
  } finally {
    if (fitTurns.get(key) === turn) fitTurns.delete(key)
  }
}

async function fitPageWidthNow(view: WebviewElement, on: boolean, pageId: string, stale: () => boolean): Promise<void> {
  try {
    // A page that is not shown has no width to fit to, and its zoom may be shared with another page of the
    // same site that is shown: it is fitted again when it is shown.
    const pane = view.clientWidth
    if (on && !(pane > 0)) return
    view.setZoomFactor(1)
    if (!on) {
      fitFactors.delete(pageId)
      view.setZoomFactor(ownZoom(pageId))
      return
    }
    // Measured once the page is at its own size again, so that it lays itself out as it does unshrunk.
    let width = 0
    for (let tries = 0; tries < 20; tries++) {
      const [inner, scroll] = (await view.executeJavaScript('[window.innerWidth, Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0)]')) as [number, number]
      if (stale()) return
      width = scroll
      if (Math.abs(inner - pane) <= 24) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (stale()) return
    const factor = Number.isFinite(width) && width > pane && pane > 0 ? Math.max(MIN_SHRINK, pane / width) : 1
    if (factor === 1) fitFactors.delete(pageId)
    else fitFactors.set(pageId, factor)
    applyFit(pageId)
    view.dataset.shrink = `${width}/${pane}=${factor.toFixed(3)}`
  } catch {
    // The page went, or is not loaded yet: it is fitted again when it stops loading.
  }
}

const MIN_PAGE_SIZE = 100
const MAX_PAGE_SIZE = 4096

function BrowserPageSizeDialog(props: {
  initial: Required<ViewportSize>
  onApply: (size: Required<ViewportSize>) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [width, setWidth] = useState(String(props.initial.width))
  const [height, setHeight] = useState(String(props.initial.height))
  const next = { width: Number(width), height: Number(height) }
  const valid = [next.width, next.height].every((value) =>
    Number.isInteger(value) && value >= MIN_PAGE_SIZE && value <= MAX_PAGE_SIZE)
  useEffect(() => { dialog.current?.showModal() }, [])

  return (
    <dialog ref={dialog} className="modal browser-page-size" aria-labelledby={title} onCancel={(event) => {
      event.preventDefault()
      props.onClose()
    }}>
      <header className="modal-head"><h1 id={title}>{t('Custom page size')}</h1></header>
      <form onSubmit={(event) => {
        event.preventDefault()
        if (valid) props.onApply(next)
      }}>
        <div className="launch-options">
          <label>{t('Width (px)')}
            <input type="number" min={MIN_PAGE_SIZE} max={MAX_PAGE_SIZE} required autoFocus
              value={width} onChange={(event) => setWidth(event.currentTarget.value)} />
          </label>
          <label>{t('Height (px)')}
            <input type="number" min={MIN_PAGE_SIZE} max={MAX_PAGE_SIZE} required
              value={height} onChange={(event) => setHeight(event.currentTarget.value)} />
          </label>
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>{t('Cancel')}</button>
          <button type="submit" className="primary" disabled={!valid}>{t('Apply')}</button>
        </footer>
      </form>
    </dialog>
  )
}

/**
 * The mouse's back and forward buttons over a web page (or its bar) go through that page's own history,
 * and do nothing where it has none that way. False when the pointer (`at`, in the window) is over no page.
 */
export function stepPageUnderPointer(step: -1 | 1, at: { x: number; y: number }): boolean {
  const over = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('.web-frame, .web-body')
  if (!over) return false
  const pageId = over.dataset.page ?? over.querySelector<HTMLElement>('.web-slot')?.dataset.page
  const view = pageId && ready.has(pageId) ? views.get(pageId) : undefined
  if (pageId && view && (step === -1 ? view.canGoBack() : view.canGoForward())) fromBar(pageId, () => (step === -1 ? view.goBack() : view.goForward()))
  return true
}

/** The id of the page a tab shows, once it is ready (for the main process, which works an agent's tab). */
/** What the person last asked of a page from its bar, to be done again once they agree to leave it. */
const barActions = new Map<string, { run: () => void; at: number }>()
function fromBar(pageId: string, run: () => void): void {
  barActions.set(pageId, { run, at: Date.now() })
  run()
}

/** What is asked before a page with something unsaved is left or closed. `pages`: their sites or files. */
export const leavingQuestion = (pages: readonly string[]): string =>
  t('Leave {pages}? Changes you made may not be saved.', { pages: pages.join(', ') })

/** A page stayed because something in it is not saved: asks, and on a yes does again what was asked of it. */
function askToLeave(guestId: number, byPerson: boolean): void {
  const id = [...attached].find(([, guest]) => guest === guestId)?.[0]
  const url = id && views.get(id)?.getURL()
  if (!id || !url) return
  const bar = barActions.get(id)
  barActions.delete(id)
  const action = bar && Date.now() - bar.at < 10_000 ? bar.run : null
  // A page out of sight, or one leaving again and again by itself, stays without a question.
  if (!slots.has(id) || (!action && !byPerson)) return
  if (!confirm(leavingQuestion([leavingPageName(url)]))) return
  void window.oyakata.leaveBrowserPage(guestId, !action).then(() => action?.())
}

export function guestIdOf(pageId: string): number | undefined {
  // A page whose site asks who the person is has loaded nothing yet, but is there.
  return navs.get(pageId)?.guestId ?? signInOf(views.get(pageId))?.guestId
}

function useNav(pageId: string): PageNav {
  return useSyncExternalStore(listeners.subscribe, () => navs.get(pageId) ?? NO_NAV)
}

/** Whether a page is making sound now. */
export function usePageAudible(pageId: string): boolean {
  return useSyncExternalStore(listeners.subscribe, () => {
    const guest = attached.get(pageId)
    return guest !== undefined && audibleGuests.has(guest)
  })
}

// ---- Places: where in the window each shown page goes ------------------------------------

const slots = new Map<string, HTMLElement>()
const slotListeners = createListeners()
const slotsChanged = slotListeners.tell

/** Where a page is shown in a pane (under its bar): the page is laid over this place. */
export function BrowserSlot(props: { pageId: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    slots.set(props.pageId, el)
    slotsChanged()
    const watch = new ResizeObserver(slotsChanged)
    watch.observe(el)
    return () => {
      watch.disconnect()
      if (slots.get(props.pageId) === el) slots.delete(props.pageId)
      slotsChanged()
    }
  }, [props.pageId])
  return <div ref={ref} className="web-slot" data-page={props.pageId} />
}

function browserUserAgent(clean: boolean): string {
  const native = navigator.userAgent
  return clean ? native.replace(/\s+(?:Oyakata|Electron)\/\S+/gi, '') : native
}

type Rect = { left: number; top: number; width: number; height: number }

/** Loads a pairing link in another computer's page (its tab open already, or about to be). */
export function pairComputerPage(pageId: string, link: string): void {
  computerLinks.set(pageId, link)
  computerLoads.set(pageId, (computerLoads.get(pageId) ?? 0) + 1)
  computerListeners.tell()
}

/** The profile a page uses: its own while it is still in the list, else the built-in one (undefined). */
export function profileOf(page: BrowserPage, profiles: readonly BrowserProfile[] | undefined): string | undefined {
  return page.profile && profiles?.some((p) => p.id === page.profile) ? page.profile : undefined
}

/**
 * Every page of the window, each laid over its place when its tab is shown, hidden (and kept)
 * when not. `onChange` is told where a page went and its title, to keep with the state.
 */
export function BrowserLayer(props: { pages: readonly BrowserPage[]; openPages?: readonly BrowserPage[]; outOfSight: readonly string[]; idleHours?: number; profiles?: readonly BrowserProfile[]; defaultZoom?: number; cleanUserAgent: boolean; onChange: (pageId: string, change: PageChange) => void }) {
  const [rects, setRects] = useState<Map<string, Rect>>(new Map())
  const measure = useCallback(() => {
    const next = new Map<string, Rect>()
    for (const [id, el] of slots) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) next.set(id, { left: r.left, top: r.top, width: r.width, height: r.height })
    }
    setRects((was) => (same(was, next) ? was : next))
  }, [])
  // Set before the pages' own effects run, which put each page to its zoom.
  const startZoom = props.defaultZoom ?? 1
  useLayoutEffect(() => {
    defaultZoom = startZoom
    zoomListeners.tell()
  }, [startZoom])
  useLayoutEffect(() => {
    measure()
    const stop = slotListeners.subscribe(measure)
    window.addEventListener('resize', measure)
    return () => {
      stop()
      window.removeEventListener('resize', measure)
    }
  }, [measure])
  useEffect(() => window.oyakata.onBrowserAudible((guestId, audible) => {
    if (audible) audibleGuests.add(guestId)
    else audibleGuests.delete(guestId)
    changed()
  }), [])
  useEffect(() => window.oyakata.onBrowserLeaving(askToLeave), [])
  useEffect(followSignIns, [])
  // A page let go of (its tab closed) is forgotten.
  const pages = usePagesKept(props.pages, props.openPages, props.outOfSight)
  const ids = pages.map((p) => p.id).join('\n')
  useEffect(() => {
    const open = new Set(ids.split('\n'))
    for (const id of [...navs.keys()]) if (!open.has(id)) navs.delete(id)
  }, [ids])
  useEffect(() => {
    if (!viewportSizes.size && !pendingAddressLoads.size) return
    const open = new Set(props.openPages?.map((page) => page.id))
    for (const id of viewportSizes.keys()) if (!open.has(id)) viewportSizes.delete(id)
    for (const id of pendingAddressLoads.keys()) if (!open.has(id)) pendingAddressLoads.delete(id)
  }, [props.openPages])
  useEffect(() => {
    if (!computerLoads.size) return
    const open = new Set(props.openPages?.map((page) => page.id))
    for (const id of computerLoads.keys()) if (!open.has(id)) {
      computerLoads.delete(id)
      computerLinks.delete(id)
    }
  }, [props.openPages])
  return (
    <div className="web-layer">
      {pages.map((p) => (
        <PageFrame key={p.id} page={p} idleHours={p.computer ? 0 : props.idleHours ?? DEFAULT_BROWSER_IDLE_HOURS} partition={p.computer ? computerPartition(p.computer) : browserPartition(profileOf(p, props.profiles))} rect={rects.get(p.id) ?? null} defaultZoom={startZoom} cleanUserAgent={props.cleanUserAgent && !p.computer} onChange={props.onChange} />
      ))}
    </div>
  )
}

const NO_PAGES: readonly BrowserPage[] = []
/**
 * The pages to keep loaded: those given (of the workbench shown), and those that were among them and
 * hold something the person would lose, such as what they wrote or a video partway through. The others
 * are let go as another workbench is shown, and load again there: keeping all would cost their memory.
 * In the state's order whatever is shown: a page that changes places among the others loads again.
 */
function usePagesKept(given: readonly BrowserPage[], open: readonly BrowserPage[] = NO_PAGES, outOfSight: readonly string[]): readonly BrowserPage[] {
  const shown = new Set(given.map((p) => p.id))
  const shownKey = [...shown].join('\n')
  const [was, setWas] = useState({ key: shownKey, ids: [...shown] })
  const [kept, setKept] = useState<readonly string[]>([])
  // One closed, or in another window now, is not kept here.
  // Another computer's pages are kept by a rule of their own (computerPagesKept).
  const mayStay = new Set(open.filter((p) => !p.computer && outOfSight.includes(p.id)).map((p) => p.id))
  // While drawing, so that a page is not let go before it was asked about.
  if (was.key !== shownKey) {
    setWas({ key: shownKey, ids: [...shown] })
    setKept([...new Set([...kept, ...was.ids])].filter((id) => !shown.has(id) && mayStay.has(id)))
  }
  const keptKey = kept.join('\n')
  // All are asked again each time another workbench is shown: a video may have ended since.
  useEffect(() => {
    let over = false
    for (const id of keptKey ? keptKey.split('\n') : []) {
      const guest = attached.get(id)
      void (guest === undefined ? Promise.resolve(false) : window.oyakata.browserPageInUse(guest).catch(() => false)).then((inUse) => {
        if (!inUse && !over) setKept((now) => now.filter((other) => other !== id))
      })
    }
    return () => { over = true }
  }, [keptKey, shownKey])
  return open.filter((p) => shown.has(p.id) || (kept.includes(p.id) && mayStay.has(p.id)))
}

function same(a: Map<string, Rect>, b: Map<string, Rect>): boolean {
  if (a.size !== b.size) return false
  for (const [id, r] of b) {
    const o = a.get(id)
    if (!o || o.left !== r.left || o.top !== r.top || o.width !== r.width || o.height !== r.height) return false
  }
  return true
}

/** What a page tells the state: where it went, its title, and where a local PDF in it is being read. */
export type PageChange = { url?: string; title?: string; pdfView?: PdfView }

type FrameProps = { page: BrowserPage; partition: string; rect: Rect | null; defaultZoom: number; cleanUserAgent: boolean; onChange: (pageId: string, change: PageChange) => void }

/** Keep the tab, its title and its own zoom when letting go of just the guest. */
function PageFrame(props: FrameProps & { idleHours: number }) {
  const { page: { id, url }, idleHours, partition } = props
  const shown = props.rect !== null
  const [released, setReleased] = useState<BrowserPosition | null>(null)
  const hiddenSince = useRef<number | null>(null)
  useLayoutEffect(() => () => { userZooms.delete(id) }, [id, partition])
  useLayoutEffect(() => {
    if (shown) {
      hiddenSince.current = null
      if (released) setReleased(null)
      return
    }
    if (released) return
    if (!idleHours) {
      hiddenSince.current = null
      return
    }
    hiddenSince.current ??= Date.now()
    const delay = browserIdleDelay(idleHours, hiddenSince.current, Date.now())
    if (delay === null || !/^https?:\/\//i.test(url)) return
    let cancelled = false
    const view = views.get(id)
    const stillIdle = () => !cancelled && view && views.get(id) === view && ready.has(id) &&
      !slots.has(id) && !pendingAddressLoads.has(id) && !view.isLoading() && view.getURL() === url
    const check = async () => {
      try {
        if (view && stillIdle()) {
          const position = await window.oyakata.idleBrowserPosition(view.getWebContentsId(), url)
          if (position && stillIdle()) {
            setReleased(position)
            return
          }
        }
      } catch {
        // A busy or unreachable page stays loaded.
      }
      if (!cancelled) timer = setTimeout(check, 5 * 60_000)
    }
    let timer = setTimeout(check, delay)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [id, url, partition, shown, idleHours, released])
  if (released && !shown) return null
  return <LivePageFrame {...props} restore={released} />
}

function LivePageFrame(props: FrameProps & { restore: BrowserPosition | null }) {
  const { page } = props
  const viewport = useViewportSize(page.id)
  const load = useSyncExternalStore(computerListeners.subscribe, () => computerLoads.get(page.id) ?? 0)
  const nav = useNav(page.id)
  const signIn = useSyncExternalStore(signInListeners.subscribe, () => signInOf(views.get(page.id))?.ask ?? null)
  const shrink = useShrinks(browserOrigin(nav.url))
  const onChange = useRef(props.onChange)
  onChange.current = props.onChange
  const cleanUserAgent = useRef(props.cleanUserAgent)
  cleanUserAgent.current = props.cleanUserAgent
  const muted = useRef(page.muted === true)
  muted.current = page.muted === true
  const holder = useRef<HTMLDivElement>(null)
  // A page that did not load shows nothing by itself (offline, a server that is not there).
  /** A page that could not be loaded, or (`gone`) whose page process ended, crashed or killed. `away`: another computer's, which is loaded again by itself. */
  const [failed, setFailed] = useState<{ url: string; reason: string; gone?: true; away?: true } | null>(null)
  /** How often it was loaded again by itself since it last was there, or was last looked at. */
  const tries = useRef(0)
  useLayoutEffect(() => {
    const box = holder.current
    if (!box) return
    const view = document.createElement('webview') as WebviewElement
    view.className = 'web-view'
    view.setAttribute('allowpopups', '')
    // The browser's own session, apart from the app's (the main process refuses any other).
    view.setAttribute('partition', props.partition)
    const cleanAtAttach = cleanUserAgent.current
    if (cleanAtAttach) view.setAttribute('useragent', browserUserAgent(true))
    // So that the page knows it is in a tab, not on a phone.
    if (page.computer) view.setAttribute('useragent', `${navigator.userAgent} ${COMPUTER_TAB_AGENT}`)
    const id = page.id
    /** How many documents this page has begun to load, and which of them came from that computer itself. */
    let loads = 0
    let answered = -1
    const preview = followPreviewStart(id, (url) => void view.loadURL(url).catch(() => {}))
    const update = () => {
      if (!ready.has(id)) return
      navs.set(id, { guestId: view.getWebContentsId(), url: view.getURL(), title: view.getTitle(), loading: view.isLoading(), canBack: view.canGoBack(), canForward: view.canGoForward() })
      changed()
    }
    const went = (e: Event) => {
      const url = (e as Event & { url?: string; isMainFrame?: boolean }).url
      if ((e as { isMainFrame?: boolean }).isMainFrame === false) return
      update()
      if (url) onChange.current(id, { url })
    }
    // Its first document is there, with nothing of it run yet: a muted page is silent from its start.
    // (At did-attach the view does not always know its guest yet, and throws. Should it not here
    // either, it is asked again when the page is ready.)
    const meetGuest = () => {
      if (attached.has(id) || views.get(id) !== view) return
      let guest: number
      try {
        guest = view.getWebContentsId()
      } catch {
        return
      }
      attached.set(id, guest)
      view.setAudioMuted(muted.current)
      changed()
    }
    view.addEventListener('load-commit', meetGuest)
    view.addEventListener('dom-ready', meetGuest)
    view.addEventListener('dom-ready', () => {
      if (!ready.has(id) && cleanAtAttach !== cleanUserAgent.current) {
        view.setUserAgent(browserUserAgent(cleanUserAgent.current))
      }
      ready.add(id)
      computerLinks.delete(id)
      update()
      const loadAddress = pendingAddressLoads.get(id)
      pendingAddressLoads.delete(id)
      loadAddress?.(view)
      // Whether that computer answered, or what stands before it did (a load that failed says 0).
      const load = loads
      if (page.computer) void view.executeJavaScript("performance.getEntriesByType('navigation')[0]?.responseStatus").then((status: unknown) => {
        if (views.get(id) !== view || load !== loads || typeof status !== 'number' || !status) return
        const url = view.getURL()
        if (computerMayComeBack(page.computer!, url, { status })) return setFailed({ url, reason: `HTTP ${status}`, away: true })
        tries.current = 0
        answered = load
        onChange.current(id, { title: view.getTitle() })
        // Its sessions, as its own page tells them, to list them in the sidebar; asked again with each load.
        void followComputerList(id, (code) => view.executeJavaScript(code).catch(() => undefined), () => views.get(id) === view && load === loads)
        setFailed((f) => (f?.away ? null : f))
      }).catch(() => {})
    })
    view.addEventListener('did-navigate', (event) => {
      if ((event as Event & { httpResponseCode: number }).httpResponseCode > 0) preview?.end()
      went(event)
    })
    view.addEventListener('did-navigate-in-page', went)
    view.addEventListener('page-title-updated', (e) => {
      update()
      // Another computer is named by its own page only, not by one shown in its place.
      if (page.computer && answered !== loads) return
      onChange.current(id, { title: (e as Event & { title?: string }).title ?? '' })
    })
    view.addEventListener('did-start-loading', update)
    view.addEventListener('did-start-navigation', (e) => {
      const { isMainFrame, isInPlace } = e as Event & { isMainFrame?: boolean; isInPlace?: boolean }
      if (isMainFrame && !isInPlace) {
        loads++
        preview?.navigating()
        // What it told is not known to be so any more, till its page tells it again.
        if (page.computer) computerListStale(id)
        barActions.delete(id)
        // What is said of a computer that is away stays until it is there: it does not come and go with each try.
        setFailed((f) => (f?.away ? f : null))
        for (const fn of documentListeners) fn(id)
      }
    })
    view.addEventListener('did-fail-load', (e) => {
      const { errorCode, errorDescription, validatedURL, isMainFrame } = e as Event & { errorCode: number; errorDescription: string; validatedURL: string; isMainFrame: boolean }
      if (isMainFrame) preview?.failed(validatedURL, errorCode)
      // -3 is a load given up on (Stop, or another address asked for): the page there stays.
      // An address of another kind (mailto:) leaves it there too.
      if (isMainFrame && errorCode !== -3 && /^(https?|file):/i.test(validatedURL)) {
        const away = page.computer && computerMayComeBack(page.computer, validatedURL, { error: errorCode })
        setFailed({ url: validatedURL, reason: errorDescription, ...(away ? { away: true } : {}) })
      }
    })
    view.addEventListener('did-stop-loading', update)
    // The page's own process ended (a crash, out of memory, killed): it would stay a blank area.
    view.addEventListener('render-process-gone', (e) => {
      const reason = (e as Event & { details?: { reason?: string } }).details?.reason ?? ''
      if (reason === 'clean-exit') return
      // What its sessions were said to be is not known now.
      if (page.computer) computerListStale(id)
      setFailed({ url: view.getURL() || page.url, reason, gone: true })
      update()
    })
    const position = props.restore
    if (position) view.addEventListener('did-finish-load', () => {
      if (views.get(id) !== view || view.getURL() !== page.url || pendingAddressLoads.has(id)) return
      void view.executeJavaScript(`window.scrollTo({left:${position.x},top:${position.y},behavior:'instant'})`).catch(() => {})
    }, { once: true })
    // A local PDF opens where it was read (its zoom and place), as the reader's open parameters say.
    view.src = computerLinks.get(id) ?? (pdfViewAddress(page.url, page.pdfView) || 'about:blank')
    navs.set(id, { ...NO_NAV, url: page.url, title: page.title ?? '' })
    box.appendChild(view)
    views.set(id, view)
    changed()
    return () => {
      preview?.end()
      attached.delete(id)
      views.delete(id)
      navs.delete(id)
      forgetComputerList(id)
      fitFactors.delete(id)
      ready.delete(id)
      view.remove()
      // Another page is made in its place (a new link, say): what is said of this one goes.
      setFailed(null)
    }
    // Made once for the page: its address changing (it went somewhere) does not load it again.
    // Another profile makes it again, loading where the page is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, props.partition, load])
  useLayoutEffect(() => {
    const view = views.get(page.id)
    if (view && ready.has(page.id)) view.setUserAgent(browserUserAgent(props.cleanUserAgent))
  }, [page.id, props.cleanUserAgent])
  useLayoutEffect(() => {
    if (attached.has(page.id)) views.get(page.id)?.setAudioMuted(page.muted === true)
  }, [page.id, page.muted])
  // A wide page is shrunk again as the pane is resized and as the page finishes loading.
  const shrinkRef = useRef(shrink)
  shrinkRef.current = shrink
  const shrunk = useRef(false)
  useEffect(() => {
    const box = holder.current
    const view = views.get(page.id)
    if (!box || !view) return
    if (!shrink && !shrunk.current) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      if (!ready.has(page.id)) return
      shrunk.current = shrinkRef.current
      void fitPageWidth(view, shrinkRef.current, page.id)
    }
    run()
    if (!shrink) return
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(run, 150)
    })
    watch.observe(box)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [page.id, shrink, nav.url, nav.loading, props.defaultZoom])
  // The browser keeps one zoom per site, shared by its pages: a page is put back to its own zoom when it is
  // shown and as it loads, so that zooming another page of the site does not leave it zoomed.
  const shown = props.rect !== null
  // Another computer's page that is away is loaded again by itself: soon when it comes in sight or this
  // computer is on a network again, then less and less often. Each try that fails sets the next.
  useEffect(() => { if (shown) tries.current = 0 }, [shown])
  useEffect(() => {
    if (!failed?.away) return
    const again = () => {
      tries.current++
      void views.get(page.id)?.loadURL(failed.url).catch(() => {})
    }
    const timer = setTimeout(again, computerRetryDelay(tries.current, shown))
    window.addEventListener('online', again)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', again)
    }
  }, [page.id, failed, shown])
  // Shown and shrunk beside another page of its host, this page holds their zoom down: as it is hidden, closed or
  // goes to another site, the others are fitted to what they need.
  useEffect(() => {
    if (!shown) return
    const host = zoomHost(page.id)
    const partition = views.get(page.id)?.getAttribute('partition')
    return () => refitAfterLeaving(host, partition)
  }, [page.id, shown, nav.url])
  useEffect(() => {
    const view = views.get(page.id)
    if (!shown || !view || !ready.has(page.id) || nav.loading || shrinkRef.current || shrunk.current) return
    const own = ownZoom(page.id)
    view.setZoomFactor(own)
    // Another page of the site already shown has the engine's zoom changed under it: it follows this page's.
    followZoom(page.id, own)
  }, [page.id, shown, nav.url, nav.loading, props.defaultZoom])
  // The reader of a local PDF shows no place in the page's address: ask it while the page is shown, and as it is
  // hidden, and keep the answer with the page, so that the PDF opens again where it was (after a restart too).
  const pdfAddress = isLocalPdfAddress(page.url) ? page.url.split('#', 1)[0] : null
  useEffect(() => {
    if (!pdfAddress || !shown) return
    const read = async () => {
      const view = views.get(page.id)
      if (!view || !ready.has(page.id)) return
      try {
        const place = await window.oyakata.pdfReadingPlace(view.getWebContentsId())
        // The page may have gone on to another document while the reader answered: that place is not the new one's.
        if (place && views.get(page.id) === view && view.getURL().split('#', 1)[0] === pdfAddress) {
          onChange.current(page.id, { pdfView: place })
        }
      } catch {
        // A reader that is not there (yet) says nothing.
      }
    }
    const timer = setInterval(() => void read(), 2000)
    return () => {
      clearInterval(timer)
      void read()
    }
  }, [page.id, pdfAddress, shown])
  const r = props.rect
  const lastRect = useRef<Rect | null>(null)
  if (r) lastRect.current = r
  // The PDF viewer can adjust its scroll position when its viewport changes size.
  const keepSize = page.url.startsWith('file:') && isPdfFile(page.url.split('#', 1)[0] ?? '') ? lastRect.current : null
  const size = r ?? (keepSize ? { width: keepSize.width, height: keepSize.height } : undefined)
  const style: (CSSProperties & { '--web-viewport-width'?: string; '--web-viewport-height'?: string }) | undefined = viewport
    ? { ...size, '--web-viewport-width': `${viewport.width}px`, '--web-viewport-height': viewport.height === undefined ? undefined : `${viewport.height}px` }
    : size
  return (
    <div ref={holder} className={`web-frame${r ? '' : ' hidden'}${viewport ? ' sized' : ''}`} data-page={page.id} style={style}>
      {signIn && <PageSignInPanel key={signIn.id} guestId={signInOf(views.get(page.id))?.guestId ?? -1} ask={signIn} shown={r !== null} view={views.get(page.id)} />}
      {failed && !signIn && (
        <div className="web-failed" role="alert">
          <p>{failed.gone ? t('This page stopped working.') : failed.away ? t('{name} cannot be reached. This tab loads again once it can be.', { name: page.title || page.url }) : t('This page could not be loaded.')}</p>
          {failed.reason && <p className="web-failed-reason">{failed.reason}</p>}
          <button type="button" onClick={() => {
            const view = views.get(page.id)
            // A page whose process ended is loaded anew in a new one.
            if (failed.gone) setFailed(null)
            // The next try by itself waits for this one.
            if (failed.away) setFailed({ ...failed })
            void view?.loadURL(failed.url).catch(() => {})
          }}>{failed.gone ? t('Reload') : t('Try again')}</button>
        </div>
      )}
    </div>
  )
}

/**
 * A page's bar, in its pane: back, forward, reload (or stop), its address, and opening it outside.
 * `tools` go after the address (picking a part of the page for an agent, see pageNotes.tsx).
 */
function ReloadButton(props: { disabled: boolean; onReload: (ignoreCache: boolean) => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const press = useRef<number | undefined>(undefined)
  const longPressed = useRef(false)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)

  const cancelPress = useCallback(() => window.clearTimeout(press.current), [])
  useEffect(() => cancelPress, [cancelPress])
  useEffect(() => {
    if (anchor) menu.current?.querySelector('button')?.focus()
  }, [anchor])

  const open = () => {
    cancelPress()
    if (button.current && !props.disabled) setAnchor(button.current.getBoundingClientRect())
  }
  const close = () => {
    setAnchor(null)
    button.current?.focus()
  }
  const reload = (ignoreCache: boolean) => {
    close()
    props.onReload(ignoreCache)
  }

  return (
    <>
      <button
        ref={button}
        className="mini"
        disabled={props.disabled}
        aria-label={t('Reload')}
        title={t('Reload')}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(e) => {
          if (e.detail === 0 || !longPressed.current) props.onReload(false)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          open()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10') && e.key !== 'ArrowDown') return
          e.preventDefault()
          open()
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          longPressed.current = false
          press.current = window.setTimeout(() => {
            longPressed.current = true
            open()
          }, 500)
        }}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
      >
        ↻
      </button>
      {anchor && (
        <div
          ref={menu}
          className="options-menu"
          role="menu"
          aria-label={t('Reload')}
          style={{
            left: `clamp(8px, ${anchor.left}px, calc(100vw - 268px))`,
            ...(window.innerHeight - anchor.bottom < 100
              ? { bottom: window.innerHeight - anchor.top + 4 }
              : { top: anchor.bottom + 4 }),
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setAnchor(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              close()
            } else menuKeys(e.nativeEvent)
          }}
        >
          <MenuList>
            <button type="button" role="menuitem" className="menu-item" onClick={() => reload(false)}>{t('Reload')}</button>
            <button type="button" role="menuitem" className="menu-item" onClick={() => reload(true)}>{t('Reload ignoring cache')}</button>
          </MenuList>
        </div>
      )}
    </>
  )
}

const FIND_EVENT = 'oyakata:find-in-browser'

export function requestBrowserFind(target: EventTarget | null): boolean {
  const body = target instanceof Element ? target.closest('.web-body') : null
  const controls = body?.querySelector('.web-controls')
  if (!controls) return false
  controls.dispatchEvent(new Event(FIND_EVENT))
  return true
}

interface PageMatch {
  requestId: number
  activeMatchOrdinal: number
  matches: number
  finalUpdate: boolean
}

function BrowserFind({ view, onClose }: { view: WebviewElement; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const requestId = useRef<number | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [match, setMatch] = useState<PageMatch>()
  useLayoutEffect(() => {
    input.current?.focus()
    const receive = (event: Event) => {
      const result = (event as Event & { result: PageMatch }).result
      if (result.finalUpdate && result.requestId === requestId.current) setMatch(result)
    }
    const documentAddress = view.getURL().split('#', 1)[0]
    const moveWithinDocument = (event: Event) => {
      const { url, isMainFrame } = event as Event & { url?: string; isMainFrame?: boolean }
      // Fragment links only scroll the current page. A client-side route can replace its content.
      if (isMainFrame !== false && url && url.split('#', 1)[0] !== documentAddress) onClose()
    }
    view.addEventListener('found-in-page', receive)
    view.addEventListener('did-navigate', onClose)
    view.addEventListener('did-navigate-in-page', moveWithinDocument)
    return () => {
      view.removeEventListener('found-in-page', receive)
      view.removeEventListener('did-navigate', onClose)
      view.removeEventListener('did-navigate-in-page', moveWithinDocument)
      if (view.isConnected) view.stopFindInPage('clearSelection')
    }
  }, [view, onClose])
  const find = (text: string, forward: boolean, newSearch: boolean) => {
    if (text) requestId.current = view.findInPage(text, { forward, findNext: newSearch })
    else {
      requestId.current = undefined
      view.stopFindInPage('clearSelection')
    }
  }
  const close = () => {
    onClose()
    view.focus()
  }
  const step = (forward: boolean) => {
    if (match?.matches) find(query, forward, false)
  }
  return (
    <div className="terminal-search web-find" role="search" onKeyDown={(e) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      } else if (e.key === 'Enter' && e.target === input.current) {
        e.preventDefault()
        step(!e.shiftKey)
      }
    }}>
      <input ref={input} aria-label={t('Find in page')} placeholder={t('Find in page')} spellCheck={false} value={query}
        onChange={(e) => {
          const text = e.currentTarget.value
          setQuery(text)
          setMatch(undefined)
          find(text, true, true)
        }} />
      <span className="ts-count" aria-live="polite">{match && (match.matches ? `${match.activeMatchOrdinal} / ${match.matches}` : t('No results'))}</span>
      <button type="button" className="mini" aria-label={t('Previous match')} title={t('Previous match')} disabled={!match?.matches} onClick={() => step(false)}>↑</button>
      <button type="button" className="mini" aria-label={t('Next match')} title={t('Next match')} disabled={!match?.matches} onClick={() => step(true)}>↓</button>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close (Esc)')} onClick={close}>×</button>
    </div>
  )
}

export function BrowserBar(props: {
  pageId: string
  initialUrl: string
  recentLocalPages?: readonly string[]
  /** The extra profiles, the one this page uses (none: the built-in one), and a change of it. Nothing to choose without extra profiles. */
  profiles?: readonly BrowserProfile[]
  profile?: string
  onProfile?: (profile: string | undefined) => void
  onVisitAddress: (address: string) => void
  onNewTab: () => void
  onAnnotate: () => void
  /** Draws on a picture of the page, for an agent (see pageDrawing.tsx). */
  onDraw?: () => void
  tools?: ReactNode
}) {
  const nav = useNav(props.pageId)
  const [copyStatus, sayCopy] = useForAWhile<string>(2500)
  const copyImage = async () => {
    const view = shownPageView(props.pageId)
    const copied = view && await window.oyakata.copyPageImage(view.webContentsId).catch(() => false)
    sayCopy(copied ? t('Copied') : t('Could not copy the image.'))
  }
  const origin = browserOrigin(nav.url)
  const viewport = useViewportSize(props.pageId)
  const shrinks = useShrinks(origin)
  const pageZoom = useUserZoom(props.pageId)
  const startZoom = useDefaultZoom()
  const url = nav.url && nav.url !== 'about:blank' ? nav.url : ''
  const [typed, setTyped] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const [siteToClear, setSiteToClear] = useState<{ guestId: number; origin: string } | null>(null)
  const [customSize, setCustomSize] = useState<Required<ViewportSize> | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const [findView, setFindView] = useState<WebviewElement>()
  const closeFind = useCallback(() => setFindView(undefined), [])
  const openFind = useCallback(() => {
    const view = views.get(props.pageId)
    if (!view || !ready.has(props.pageId)) return
    const search = controls.current?.querySelector<HTMLInputElement>('.web-find input')
    if (search) {
      search.focus()
      search.select()
    }
    setFindView(view)
  }, [props.pageId])
  const newTab = useRef(props.onNewTab)
  newTab.current = props.onNewTab
  const annotate = useRef(props.onAnnotate)
  annotate.current = props.onAnnotate
  useEffect(() => {
    const el = controls.current
    el?.addEventListener(FIND_EVENT, openFind)
    const off = window.oyakata.onBrowserShortcut((guestId, action) => {
      if (guestId !== nav.guestId || document.querySelector('dialog:modal, .modal-backdrop, .palette-overlay')) return
      if (action === 'find') openFind()
      else if (action === 'new-tab') newTab.current()
      else if (action === 'annotate') annotate.current()
      else if (action === 'zoom-in') stepPageZoom(props.pageId, 1)
      else if (action === 'zoom-out') stepPageZoom(props.pageId, -1)
      else if (action === 'zoom-reset') stepPageZoom(props.pageId, null)
      else if (isPaneMove(action) || action === 'close-tab') return // The window does it (App.tsx).
      else if (action === 'area-next' || action === 'area-previous') moveFocusArea(action === 'area-next' ? 1 : -1)
      else {
        input.current?.focus()
        input.current?.select()
      }
    })
    return () => {
      el?.removeEventListener(FIND_EVENT, openFind)
      off()
    }
  }, [nav.guestId, openFind, props.pageId])
  const addressField = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const historyId = useId()
  const [historyAnchor, setHistoryAnchor] = useState<DOMRect | null>(null)
  const [selected, setSelected] = useState(-1)
  const query = (typed ?? '').trim()
  const matches = query.startsWith('?') ? [] : matchLocalBrowserPages(props.recentLocalPages ?? [], query)
  const expanded = !!historyAnchor && matches.length > 0
  const setSize = (size: ViewportSize | undefined) => setViewportSize(props.pageId, size)
  const closeSize = () => {
    setCustomSize(null)
    requestAnimationFrame(() => controls.current?.querySelector<HTMLButtonElement>('.web-width-menu-button')?.focus())
  }
  // A new page with nothing loaded: its address is to be typed.
  useEffect(() => {
    if (!props.initialUrl) input.current?.focus()
  }, [props.initialUrl])
  useEffect(() => {
    if (expanded && selected >= 0) results.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
  }, [expanded, selected])

  const showHistory = () => setHistoryAnchor(addressField.current?.getBoundingClientRect() ?? null)
  const hideHistory = () => {
    setHistoryAnchor(null)
    setSelected(-1)
  }
  const view = () => views.get(props.pageId)
  const go = (address: string | null) => {
    if (!address) return setRefused(true)
    setRefused(false)
    hideHistory()
    const field = input.current
    const load = (target: WebviewElement, wasDeferred: boolean) => {
      // Keep any new text typed while waiting, and leave focus where the user moved it.
      setTyped((value) => value === typed ? null : value)
      fromBar(props.pageId, () => void target.loadURL(address).then(() => props.onVisitAddress(address)).catch(() => {}))
      if (!wasDeferred || field === document.activeElement) target.focus()
    }
    const target = view()
    if (target && ready.has(props.pageId)) load(target, false)
    else pendingAddressLoads.set(props.pageId, (target) => load(target, true))
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
      e.preventDefault()
      if (!expanded) showHistory()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((index) => index < 0 ? (step > 0 ? 0 : matches.length - 1) : (index + step + matches.length) % matches.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go((expanded && matches[selected]) || browserAddressOrSearch(typed ?? url))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (expanded) return hideHistory()
      setTyped(null)
      setRefused(false)
      input.current?.blur()
    }
  }
  return (
    <div className="web-controls" ref={controls}>
      <div className="web-bar" role="toolbar" aria-label={t('Browser')}>
        <button className="mini" disabled={!nav.canBack} aria-label={t('Back')} title={t('Back')} onClick={() => fromBar(props.pageId, () => view()?.goBack())}>
          ←
        </button>
        <button className="mini" disabled={!nav.canForward} aria-label={t('Forward')} title={t('Forward')} onClick={() => fromBar(props.pageId, () => view()?.goForward())}>
          →
        </button>
        {nav.loading ? (
          <button className="mini" aria-label={t('Stop')} title={t('Stop')} onClick={() => view()?.stop()}>
            ×
          </button>
        ) : (
          <ReloadButton
            disabled={!url || !ready.has(props.pageId)}
            onReload={(ignoreCache) => fromBar(props.pageId, () => {
              if (ignoreCache) view()?.reloadIgnoringCache()
              else view()?.reload()
            })}
          />
        )}
        <div ref={addressField} className={`web-address${refused ? ' refused' : ''}`}>
          <input
            ref={input}
            value={typed ?? url}
            placeholder={t('Type an address or search')}
            aria-label={t('Address')}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? historyId : undefined}
            aria-activedescendant={expanded && matches[selected] ? `${historyId}-${selected}` : undefined}
            aria-invalid={refused || undefined}
            title={refused ? t('Enter a web or file address, or start the search with ?') : undefined}
            spellCheck={false}
            onChange={(e) => {
              setTyped(e.target.value)
              setRefused(false)
              setSelected(-1)
              if (!historyAnchor) showHistory()
            }}
            onFocus={(e) => {
              e.target.select()
              showHistory()
            }}
            onClick={() => { if (!historyAnchor) showHistory() }}
            onBlur={hideHistory}
            onKeyDown={keys}
          />
          {viewport && (
            <button
              type="button"
              className="web-viewport-chip"
              title={t(viewport.height === undefined ? 'Reset page width' : 'Reset page size')}
              aria-label={viewport.height === undefined
                ? t('Reset page width ({width} px)', { width: viewport.width })
                : t('Reset page size ({width} × {height} px)', { width: viewport.width, height: viewport.height })}
              onClick={() => { setSize(undefined); input.current?.focus() }}
            >
              {viewport.height === undefined
                ? t('{width} px', { width: viewport.width })
                : t('{width} × {height} px', { width: viewport.width, height: viewport.height })}
            </button>
          )}
          {pageZoom !== startZoom && (
            <button
              type="button"
              className="web-viewport-chip"
              title={t('Reset zoom')}
              aria-label={t('Reset zoom ({percent}%)', { percent: Math.round(pageZoom * 100) })}
              onClick={() => { stepPageZoom(props.pageId, null); input.current?.focus() }}
            >
              {t('{percent}%', { percent: Math.round(pageZoom * 100) })}
            </button>
          )}
          {copyStatus && <span role="status" className="web-copy-status">{copyStatus}</span>}
          {expanded && (
            <div
              ref={results}
              id={historyId}
              className="options-menu web-history"
              role="listbox"
              aria-label={t('Recent local pages')}
              style={{
                left: historyAnchor.left,
                width: historyAnchor.width,
                ...(window.innerHeight - historyAnchor.bottom < 160 && historyAnchor.top > window.innerHeight - historyAnchor.bottom
                  ? { bottom: window.innerHeight - historyAnchor.top + 4, maxHeight: Math.min(240, historyAnchor.top - 8) }
                  : { top: historyAnchor.bottom + 4, maxHeight: Math.min(240, window.innerHeight - historyAnchor.bottom - 8) }),
              }}
            >
              {matches.map((address, i) => (
                <button
                  type="button"
                  key={address}
                  id={`${historyId}-${i}`}
                  className="menu-item web-history-option"
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === selected}
                  title={address}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => go(address)}
                >
                  {address}
                </button>
              ))}
            </div>
          )}
        </div>
        {props.tools}
        <button
          className="mini"
          disabled={!/^https?:\/\//i.test(url)}
          aria-label={t('Open in your browser')}
          title={t('Open in your browser')}
          onClick={() => window.open(url)}
        >
          ↗
        </button>
        <button className="mini" disabled={!url} aria-label={t('Developer tools')} title={t('Developer tools')} onClick={() => view()?.openDevTools()}>
          {'</>'}
        </button>
        <ChipMenu className="web-width-menu-button" ariaLabel={t('Browser options')} title={t('Browser options')} label="⋯" below minRoomBelow={290}>
          {(close) => (
            <MenuList>
              <button type="button" className="menu-item" role="menuitem" disabled={!nav.guestId} onClick={() => { close(); openFind() }}>
                {t('Find in page')}
              </button>
              <button type="button" className="menu-item" role="menuitem" disabled={!nav.guestId} onClick={() => { close(); void copyImage() }}>
                {t('Copy visible area as image')}
              </button>
              {props.onDraw && (
                <button type="button" className="menu-item" role="menuitem" disabled={!nav.guestId} onClick={() => { close(); props.onDraw?.() }}>
                  {t('Draw on the page')}
                </button>
              )}
              <MenuItem
                label={t('Shrink wide pages to fit')}
                toggle
                checked={shrinks}
                onPick={() => { if (origin) setShrinks(origin, !shrinks); close() }}
              />
              {props.profiles?.length && props.onProfile ? (
                <>
                  <div className="menu-heading">{t('Profile')}</div>
                  <MenuItem label={t('Default')} checked={!props.profile} onPick={() => { props.onProfile?.(undefined); close() }} />
                  {props.profiles.map((p) => (
                    <MenuItem key={p.id} label={p.name} checked={props.profile === p.id} onPick={() => { props.onProfile?.(p.id); close() }} />
                  ))}
                </>
              ) : null}
              <div className="menu-heading">{t('Page size')}</div>
              <MenuItem label={t('Fit to pane')} checked={!viewport} onPick={() => { setSize(undefined); close() }} />
              {viewportPresets.map(({ label, width }) => (
                <MenuItem key={width} label={t(label)} hint={t('{width} px', { width })} checked={viewport?.width === width && viewport.height === undefined} onPick={() => { setSize({ width }); close() }} />
              ))}
              <button type="button" className="menu-item" role="menuitem" onClick={() => {
                const guest = view()
                setCustomSize({
                  width: viewport?.width ?? Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, guest?.clientWidth || 1024)),
                  height: viewport?.height ?? Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, guest?.clientHeight || 768)),
                })
                close()
              }}>{t('Custom page size…')}</button>
              {origin && nav.guestId !== undefined && (
                <button className="menu-item" type="button" role="menuitem" onClick={() => {
                  if (nav.guestId === undefined) return
                  close()
                  setSiteToClear({ guestId: nav.guestId, origin })
                }}>
                  {t('Clear site data…')}
                </button>
              )}
            </MenuList>
          )}
        </ChipMenu>
        {customSize && <BrowserPageSizeDialog initial={customSize} onClose={closeSize} onApply={(size) => { setSize(size); closeSize() }} />}
        {siteToClear && <BrowserSiteDataDialog {...siteToClear} onClose={() => setSiteToClear(null)} />}
      </div>
      {findView && <BrowserFind view={findView} onClose={closeFind} />}
    </div>
  )
}

export function BrowserDownloadShelf(props: { pageId: string }) {
  const { guestId } = useNav(props.pageId)
  return guestId === undefined ? null : <BrowserDownloads key={guestId} guestId={guestId} />
}

/** A page's tab title: its title, else where it is, else a new tab. */
export function pageTabTitle(page: BrowserPage | undefined, nav?: PageNav): string {
  // Another computer's page: the name kept for it, never its address with a pairing code.
  if (page?.computer) return page.title || page.url
  const url = nav?.url || page?.url || ''
  // A page with no title of its own is given its address as one: that is no title.
  const title = [nav?.title, page?.title].find((t) => t && t !== url && t !== 'about:blank')
  if (title) return title
  try {
    if (url && url !== 'about:blank') return new URL(url).host || url
  } catch {
    // Not an address to read: shown as it is.
  }
  return url && url !== 'about:blank' ? url : t('New tab')
}

/** A page's tab title, following the page. */
/** How many wait for the person on each other computer whose page is loaded. */
export function useComputersWaiting(pages: readonly BrowserPage[]): ReadonlyMap<string, AttentionSummary> {
  useSyncExternalStore(listeners.subscribe, () => pages.map((p) => (p.computer ? navs.get(p.id)?.title : '')).join('\n'))
  return new Map(pages.flatMap((p) => (p.computer ? [[p.id, readOtherComputerTitle(navs.get(p.id)?.title ?? '')] as const] : [])))
}

export function usePageTabTitle(page: BrowserPage | undefined): string {
  const nav = useNav(page?.id ?? '')
  return pageTabTitle(page, page ? nav : undefined)
}
