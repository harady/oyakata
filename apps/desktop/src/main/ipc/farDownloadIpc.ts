// The page's download of a file on another machine (see farDownload.ts): only the app's own page asks
// for one (ipcGuard.ts), and where it goes is what the person picks in the system's window.

import { join } from 'node:path'
import { app, BrowserWindow, dialog, type IpcMain } from 'electron'
import { machineKey, viewableFolders } from '@oyakata/core'
import { stateNamingSessions } from '../appState'
import { actOnFarDownload, downloadFar, farDownloads } from '../farDownload'
import { farPiece } from '../farFiles'
import { isTestRun } from '../hiddenRun'
import { farSessionCurrent } from '../machineIdentity'
import { revealPath } from '../outsideApp'

export function registerFarDownloadIpc(ipcMain: IpcMain): void {
  ipcMain.handle('files:download', (e, place: unknown) => downloadFar(e.sender, place, {
    piece: farPiece,
    sessions: () => stateNamingSessions()?.sessions ?? [],
    folders: (session) => viewableFolders(stateNamingSessions()?.settings, session),
    current: (session) => farSessionCurrent(session.id, machineKey(session.cwd) ?? ''),
    choose: async (name) => {
      // A test run names the place, as no one is there to pick (as for file:save-copy).
      const named = isTestRun() ? process.env.OYAKATA_SAVE_COPY_TO : undefined
      if (named) return named
      const window = BrowserWindow.fromWebContents(e.sender)
      const options = { defaultPath: join(app.getPath('downloads'), name) }
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      return picked.canceled ? null : picked.filePath || null
    },
  }))
  ipcMain.handle('files:downloads', (e) => farDownloads(e.sender))
  ipcMain.handle('files:download-action', (e, id: unknown, action: unknown) => actOnFarDownload(e.sender, id, action, revealPath))
}
