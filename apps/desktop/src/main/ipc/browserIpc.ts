import { app, type IpcMain } from 'electron'
import { saveAttachment } from '../attachments'
import { clearBrowserCookies, clearBrowserSiteData, picturePart } from '../browser'
import { actOnBrowserDownload, browserDownloads } from '../browserDownloads'
import { windowOf } from '../mainContext'

export function registerBrowserIpc(ipcMain: IpcMain): void {
  // A picture of a part of a page of the app's browser, saved as a pasted image is: where, or null.
  ipcMain.handle('browser:picture-part', async (_e, webContentsId: unknown, rect: unknown) => {
    const png = await picturePart(webContentsId, rect)
    return png ? saveAttachment(app.getPath('userData'), new Uint8Array(png), 'image/png') : null
  })
  ipcMain.handle('browser:downloads', (e, guestId: unknown) => browserDownloads(e.sender, guestId))
  ipcMain.handle('browser:download-action', (e, guestId: unknown, id: unknown, action: unknown) => actOnBrowserDownload(e.sender, guestId, id, action))
  ipcMain.handle('browser:clear-site-data', (e, guestId: unknown, origin: unknown, cookies: unknown) => clearBrowserSiteData(e.sender, guestId, origin, cookies))
  ipcMain.handle('browser:clear-cookies', (e) => e.senderFrame === e.sender.mainFrame && windowOf(e.sender) ? clearBrowserCookies() : 'failed')
}
