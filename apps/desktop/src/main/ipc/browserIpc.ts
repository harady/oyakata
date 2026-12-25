import { app, clipboard, ClipboardItem, type IpcMain, webContents } from 'electron'
import { hiddenWindow } from '../mainContext'
import { saveAttachment } from '../attachments'
import { savedSettings } from '../appState'
import { clearBrowserStorage, clearBrowserSiteData, forgetBrowserProfile, forgetComputer, isBrowserSession, picturePart } from '../browser'
import { agentUsesGuest, tabOpened } from '../agentBrowser'
import { browserPageInUse, idleBrowserPosition } from '../browserMemory'
import { leavePage, pagesWithDrafts } from '../pageLeaving'
import { answerPageSignIn } from '../pageSignIn'
import { pdfReadingPlace } from '../pdfView'
import { actOnBrowserDownload, browserDownloads } from '../browserDownloads'

export function registerBrowserIpc(ipcMain: IpcMain): void {
  // A picture of a part of a page of the app's browser, saved as a pasted image is: where, or null.
  ipcMain.handle('browser:picture-part', async (_e, webContentsId: unknown, rect: unknown) => {
    const png = await picturePart(webContentsId, rect)
    return png ? saveAttachment(app.getPath('userData'), new Uint8Array(png), 'image/png') : null
  })
  // A picture of a page as shown, to draw on: given back, not saved, so drawing leaves nothing behind
  // (what is kept is the picture with the drawing, saved as a note's).
  ipcMain.handle('browser:picture-page', async (_e, webContentsId: unknown, size: unknown) => {
    const s = (size && typeof size === 'object' ? size : {}) as Record<string, unknown>
    const png = await picturePart(webContentsId, { x: 0, y: 0, width: s.width, height: s.height })
    return png ? `data:image/png;base64,${png.toString('base64')}` : null
  })
  // Capture the guest's viewport only, including the chosen page size, without saving a file.
  ipcMain.handle('browser:copy-page-image', async (event, id: unknown) => {
    const page = typeof id === 'number' ? webContents.fromId(id) : undefined
    if (!page || page.isDestroyed() || page.hostWebContents !== event.sender || page.getType() !== 'webview' || !isBrowserSession(page.session)) return false
    const url = page.getURL()
    // Suppress the viewport rails for this capture only. Cropping would change the chosen size.
    const key = await page.insertCSS(':root { scrollbar-width: none !important; }', { cssOrigin: 'user' }).catch(() => null)
    if (!key) return false
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      // insertCSS resolves before the new frame is painted. Do not capture the old scrollbar.
      const painted = await Promise.race([
        page.executeJavaScriptInIsolatedWorld(1001, [{
          code: 'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
        }]),
        new Promise<boolean>((resolve) => { timeout = setTimeout(() => resolve(false), 2000) }),
      ])
      if (!painted || page.isDestroyed() || page.getURL() !== url) return false
      const image = await page.capturePage()
      if (image.isEmpty() || page.isDestroyed() || page.hostWebContents !== event.sender || page.getURL() !== url) return false
      const png = new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
      const item = new ClipboardItem({ 'image/png': png })
      if (hiddenWindow) {
        (globalThis as { oyakataTestClipboardImage?: ClipboardItem }).oyakataTestClipboardImage = item
        // Only the round-trip check on a disposable hosted runner may replace the real clipboard.
        if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.env.OYAKATA_E2E_COPY_IMAGE !== '1') return true
      }
      await clipboard.write([item])
      return true
    } catch {
      return false
    } finally {
      clearTimeout(timeout)
      if (!page.isDestroyed()) await page.removeInsertedCSS(key).catch(() => {})
    }
  })
  ipcMain.on('agentbrowser:opened', (_e, id: unknown, guestId: unknown) => tabOpened(id, guestId))
  ipcMain.handle('browser:idle-position', (e, id: unknown, url: unknown) => idleBrowserPosition(e.sender, id, url, agentUsesGuest))
  ipcMain.handle('browser:leave-page', (e, id: unknown, again: unknown) => leavePage(e.sender, id, again))
  ipcMain.on('browser:sign-in-answer', (e, guestId: unknown, id: unknown, username: unknown, password: unknown) => answerPageSignIn(e.sender, guestId, id, username, password))
  ipcMain.handle('browser:pages-with-drafts', (e, ids: unknown) => pagesWithDrafts(e.sender, ids))
  ipcMain.handle('browser:in-use', (e, id: unknown) => browserPageInUse(e.sender, id, agentUsesGuest))
  ipcMain.handle('browser:pdf-view', (e, id: unknown) => pdfReadingPlace(e.sender, id))
  ipcMain.handle('browser:downloads', (e, guestId: unknown) => browserDownloads(e.sender, guestId))
  ipcMain.handle('browser:download-action', (e, guestId: unknown, id: unknown, action: unknown) => actOnBrowserDownload(e.sender, guestId, id, action))
  ipcMain.handle('browser:clear-site-data', (e, guestId: unknown, origin: unknown, cookies: unknown) => clearBrowserSiteData(e.sender, guestId, origin, cookies))
  // Only the app's page reaches it, as every handler (see ipcGuard.ts).
  ipcMain.handle('browser:clear-storage', (_e, range: unknown, types: unknown) =>
    clearBrowserStorage(range, types, (savedSettings().browserProfiles ?? []).map((profile) => profile.id)))
  ipcMain.handle('browser:forget-computer', (_e, id: unknown) => forgetComputer(id))
  ipcMain.handle('browser:forget-profile', (_e, profile: unknown) => forgetBrowserProfile(profile))
}
