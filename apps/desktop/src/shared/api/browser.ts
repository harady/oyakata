// The part of the bridge (see ../api.ts) that is about the browser tabs.

import type { BrowserAccessAnswer, BrowserAccessRequest, ShortcutKeyChoices } from '@oyakata/core'

export interface BrowserDownload {
  id: string
  name: string
  path: string
  received: number
  total: number
  status: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  mayOpen?: boolean
}

/** Why the download of a file on another machine did not start or stopped. */
export type FarDownloadProblem = 'apart' | 'outside' | 'unreadable' | 'changed' | 'session' | 'busy' | 'space' | 'taken' | 'write' | 'cancelled'

/** A file on another machine being saved here, or saved. */
export interface FarDownload extends BrowserDownload {
  machine: string
  why?: FarDownloadProblem
}

export type BrowserDownloadAction = 'cancel' | 'open' | 'reveal' | 'dismiss'

export type BrowserStorageType = 'cookies' | 'cache' | 'siteData'

export type BrowserSiteDataResult = 'cleared' | 'site-changed' | 'failed'

/** The shortcuts that go to the pane beside, which a page passes on by their IDs. */
export const PANE_MOVES = ['paneLeft', 'paneRight', 'paneUp', 'paneDown'] as const
export type PaneMove = (typeof PANE_MOVES)[number]
export const isPaneMove = (action: string): action is PaneMove => (PANE_MOVES as readonly string[]).includes(action)
export type BrowserShortcut = PaneMove | 'find' | 'address' | 'new-tab' | 'close-tab' | 'annotate' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'area-next' | 'area-previous'

/** A site of a tab that asks for a user name and a password itself (HTTP authentication). */
export interface PageSignIn {
  id: number
  /** Its host, with the port when it is not the usual one: where what is typed goes. */
  site: string
  origin: string
  /** What is typed goes there encrypted, or stays on this computer. */
  secure: boolean
  /** What was typed before was not accepted. */
  again: boolean
}

/** What the window can ask for and is told of the browser tabs. */
export interface BrowserApi {
  /** The branches a new worktree of the folder's repository may start from (newest first), and the default one; null outside a repository. */
  /** The branches a new worktree may start from (and be on), and those checked out in a worktree already. */
  /** A page of the app's browser asked to open a web page in a new window: it opens as a tab. */
  onBrowserOpen(cb: (url: string) => void): () => void
  onBrowserShortcut(cb: (guestId: number, action: BrowserShortcut) => void): () => void
  /** A page of the app's browser began or stopped making sound. */
  onBrowserAudible(cb: (guestId: number, audible: boolean) => void): () => void
  /** A page holding something unsaved was about to be left, and stayed. `byPerson`: they used it since they were last asked. */
  onBrowserLeaving(cb: (guestId: number, byPerson: boolean) => void): () => void
  /** The page may be left now. `again`: what the page itself set out to do (a link, say) is done again. */
  leaveBrowserPage(guestId: number, again: boolean): Promise<void>
  /** The site of a page asks for a user name and a password, or (null) no longer does. */
  onBrowserSignIn(cb: (guestId: number, ask: PageSignIn | null) => void): () => void
  /** The person's answer to it; without a name and a password, the page goes on without them. */
  answerBrowserSignIn(guestId: number, id: number, username?: string, password?: string): void
  /** Of these pages, about to be closed, the names (site or file) of those holding something unsaved. */
  browserPagesWithDrafts(guestIds: number[]): Promise<string[]>
  /** The keys chosen for shortcuts (settings.shortcutKeys), so a page of the browser answers to them too. */
  setBrowserShortcutKeys(choices: ShortcutKeyChoices | undefined): void
  /** Ctrl+Shift+T pressed inside a page: the app reopens the last closed page. */
  onBrowserReopen(cb: () => void): () => void
  idleBrowserPosition(guestId: number, url: string): Promise<import('../browserMemory').BrowserPosition | null>
  /** Whether a page holds something the person would lose with it (what they wrote, audio or video partway, a download, an agent). */
  browserPageInUse(guestId: number): Promise<boolean>
  /** Where the PDF in a page of the browser is being read (page, zoom, offset), or null when it cannot say. */
  pdfReadingPlace(guestId: number): Promise<import('@oyakata/core').PdfView | null>
  browserDownloads(guestId: number): Promise<BrowserDownload[]>
  onBrowserDownloads(cb: (guestId: number, rows: BrowserDownload[]) => void): () => void
  actOnBrowserDownload(guestId: number, id: string, action: BrowserDownloadAction): Promise<boolean>
  /** Electron can clear these data types only for all time, across browser profiles. */
  clearBrowserStorage(range: 'all', types: BrowserStorageType[]): Promise<BrowserSiteDataResult>
  /** Removes all another computer's page kept here, its key among it (see otherComputer.ts). */
  forgetComputer(id: string): Promise<boolean>
  /** Removes all a browser profile kept (it was removed from the settings). */
  forgetBrowserProfile(profile: string): Promise<boolean>
  clearBrowserSiteData(guestId: number, origin: string, cookies: boolean): Promise<BrowserSiteDataResult>
  /** A picture of a part of a page of the app's browser (its <webview>'s contents ID, where the part is in its view), saved: where, or null. */
  picturePagePart(webContentsId: number, rect: { x: number; y: number; width: number; height: number }): Promise<string | null>
  /** A picture of a page of the app's browser as shown (its view's width and height), as a PNG data URL, not saved; or null. */
  picturePage(webContentsId: number, size: { width: number; height: number }): Promise<string | null>
  /** Copy a browser tab's visible page to the clipboard as an image. */
  copyPageImage(webContentsId: number): Promise<boolean>
  /** The card that asks to let a session's agent use a site in its browser tab (see main/agentBrowser.ts). */
  pendingBrowserAccess(): Promise<BrowserAccessRequest[]>
  answerBrowserAccess(id: string, answer: BrowserAccessAnswer): Promise<boolean>
  onBrowserAccessRequest(listener: (request: BrowserAccessRequest) => void): () => void
  onBrowserAccessCleared(listener: (id: string, sessionId: string) => void): () => void
  /** An agent asks for its tab: the window opens it, and answers with the id of its page (null if it could not). */
  onAgentBrowserOpen(listener: (id: string, sessionId: string, url: string) => void): () => void
  answerAgentBrowserOpen(id: string, guestId: number | null): void
}
