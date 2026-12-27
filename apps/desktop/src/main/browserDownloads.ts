import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { webContents, type DownloadItem, type Session, type WebContents } from 'electron'
import { openLocalPath, revealPath } from './outsideApp'
import type { BrowserDownload } from '../shared/api'
import { localFileRunsWhenOpened } from './files'

const MAX_FINISHED = 10

interface DownloadEntry {
  row: BrowserDownload
  item?: DownloadItem
}

interface DownloadShelf {
  owner: WebContents
  entries: Map<string, DownloadEntry>
  unlisted: number
}

// Only browser guests registered by their window can send downloads to its shelf.
const shelves = new WeakMap<WebContents, DownloadShelf>()

// Keep the shelf too: its completed entries belong to the guest.
export function hasBrowserDownloads(guest: WebContents): boolean {
  const shelf = shelves.get(guest)
  return !shelf || shelf.entries.size > 0 || shelf.unlisted > 0
}

export function registerBrowserDownloadPage(guest: WebContents, owner: WebContents): void {
  shelves.set(guest, { owner, entries: new Map(), unlisted: 0 })
}

/** Those under way, of any page: one goes on with its window closed. */
let going = 0
export const browserDownloadsGoing = (): boolean => going > 0

function rowsOf(shelf: DownloadShelf): BrowserDownload[] {
  return Array.from(shelf.entries.values(), (entry) => entry.row).reverse()
}

function sendShelf(guest: WebContents, shelf: DownloadShelf): void {
  if (!shelf.owner.isDestroyed() && !guest.isDestroyed()) shelf.owner.send('browser:downloads-changed', guest.id, rowsOf(shelf))
}

async function mayOpenDownload(path: string): Promise<boolean> {
  if (!isAbsolute(path)) return false
  try {
    const file = await stat(path)
    return file.isFile() && !localFileRunsWhenOpened(path, file.mode)
  } catch {
    return false
  }
}

export function observeBrowserDownloads(browser: Session): void {
  browser.on('will-download', (event, item, guest) => {
    const shelf = guest && shelves.get(guest)
    if (event.defaultPrevented || !shelf) return
    going++
    item.once('done', () => { going-- })
    if (!item.hasUserGesture()) {
      // A site-initiated transfer still needs its guest, even without a row in the shelf.
      shelf.unlisted++
      item.once('done', () => { shelf.unlisted-- })
      return
    }
    const id = randomUUID()
    const read = (status: BrowserDownload['status']): BrowserDownload => ({
      id,
      name: item.getFilename(),
      path: item.getSavePath(),
      received: item.getReceivedBytes(),
      total: item.getTotalBytes(),
      status,
    })
    const entry: DownloadEntry = { row: read('progressing'), item }
    shelf.entries.set(id, entry)
    sendShelf(guest, shelf)

    let lastUpdate = 0
    item.on('updated', () => {
      const now = Date.now()
      if (now - lastUpdate < 150) return
      lastUpdate = now
      entry.row = read('progressing')
      sendShelf(guest, shelf)
    })
    item.once('done', (_done, state) => {
      entry.row = read(state === 'completed' || state === 'cancelled' ? state : 'interrupted')
      entry.item = undefined
      shelf.entries.delete(id)
      shelf.entries.set(id, entry)
      const finished = rowsOf(shelf).filter((row) => row.status !== 'progressing')
      for (const row of finished.slice(MAX_FINISHED)) shelf.entries.delete(row.id)
      sendShelf(guest, shelf)
      if (entry.row.status === 'completed') {
        void mayOpenDownload(entry.row.path).then((mayOpen) => {
          if (!mayOpen || shelf.entries.get(id) !== entry) return
          entry.row = { ...entry.row, mayOpen }
          sendShelf(guest, shelf)
        })
      }
    })
  })
}

function shelfFor(owner: WebContents, guestId: unknown) {
  const guest = typeof guestId === 'number' && Number.isSafeInteger(guestId) ? webContents.fromId(guestId) : undefined
  const shelf = guest && shelves.get(guest)
  return guest && shelf?.owner === owner ? { guest, shelf } : null
}

export function browserDownloads(owner: WebContents, guestId: unknown): BrowserDownload[] {
  const found = shelfFor(owner, guestId)
  return found ? rowsOf(found.shelf) : []
}

/** Only the owner can act, and any path passed to the shell comes from a completed download. */
export async function actOnBrowserDownload(owner: WebContents, guestId: unknown, id: unknown, action: unknown): Promise<boolean> {
  if (typeof id !== 'string') return false
  const found = shelfFor(owner, guestId)
  if (!found) return false
  const { guest, shelf } = found
  const entry = shelf.entries.get(id)
  if (!entry) return false
  if (action === 'cancel' && entry.item) {
    entry.item.cancel()
    return true
  }
  if (entry.item) return false
  if (action === 'dismiss') {
    shelf.entries.delete(id)
    sendShelf(guest, shelf)
    return true
  }
  if (entry.row.status !== 'completed' || !isAbsolute(entry.row.path)) return false
  if (action === 'open') {
    if (!(await mayOpenDownload(entry.row.path))) {
      entry.row = { ...entry.row, mayOpen: false }
      sendShelf(guest, shelf)
      return false
    }
    return await openLocalPath(entry.row.path, { path: entry.row.path, how: 'opened' }) === ''
  }
  if (action === 'reveal') {
    revealPath(entry.row.path)
    return true
  }
  return false
}
