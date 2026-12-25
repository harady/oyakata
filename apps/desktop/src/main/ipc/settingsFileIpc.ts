// The settings and the workbenches as a file: saved where the person picks, read from one they pick,
// and a copy of how they are now kept beside the app's state before a file is taken. What goes in is
// core's to say (see settingsFile.ts there): the page neither hands over the text nor names a place.
import { app, BrowserWindow, dialog, type IpcMain, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { lstat, open, readFile, realpath, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseState, readSettingsFile, SETTINGS_FILE_MAX_BYTES, settingsFileText } from '@oyakata/core'
import type { ExportedSettings, PickedSettingsFile } from '../../shared/api'
import { appState } from '../appState'
import { replaceFile, writeFileInPlaceSync } from '../fileInPlace'

const FILE_NAME = 'oyakata-settings.json'
const FILTERS = [{ name: 'JSON', extensions: ['json'] }]

function textNow(ownCopy: boolean): string | null {
  const state = parseState(appState())
  return state && settingsFileText(state, { platform: process.platform, at: new Date() }, ownCopy)
}

// Create a new file exclusively. For an overwrite, keep the previous export until the new
// one is complete, following a link to the file the person chose.
async function exportTo(file: string, text: string): Promise<boolean> {
  let handle
  try {
    handle = await open(file, 'wx')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    return await replaceFile(await realpath(file), Buffer.from(text), null) === 'written'
  }
  try {
    await handle.writeFile(text)
    await handle.sync()
  } catch (err) {
    // Someone else may have replaced the file while it was open.
    const [created, current] = await Promise.all([handle.stat(), lstat(file)])
    if (created.dev === current.dev && created.ino === current.ino) await unlink(file).catch(() => {})
    throw err
  } finally {
    await handle.close()
  }
  return true
}

export function registerSettingsFileIpc(ipcMain: IpcMain): void {
  ipcMain.handle('settings-file:export', async (e): Promise<ExportedSettings | null> => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const options: SaveDialogOptions = { defaultPath: join(app.getPath('documents'), FILE_NAME), filters: FILTERS }
    const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options))
    if (canceled || !filePath) return null
    try {
      const text = textNow(false)
      if (text === null || !(await exportTo(filePath, text))) return { ok: false }
      return { ok: true, path: filePath }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('settings-file:pick', async (e): Promise<PickedSettingsFile | null> => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const options: OpenDialogOptions = { properties: ['openFile'], filters: FILTERS }
    const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
    const path = filePaths[0]
    if (canceled || !path) return null
    try {
      const found = await stat(path)
      if (!found.isFile()) return { problem: 'unreadable' }
      if (found.size > SETTINGS_FILE_MAX_BYTES) return { problem: 'too-large' }
      const file = readSettingsFile(await readFile(path, 'utf8'))
      return file ? { name: basename(path), file } : { problem: 'not-settings' }
    } catch {
      return { problem: 'unreadable' }
    }
  })

  // One copy, the latest: reading it puts the settings back as they were before the last import.
  ipcMain.handle('settings-file:keep-copy', (): string | null => {
    const path = join(app.getPath('userData'), 'settings-before-import.json')
    try {
      const text = textNow(true)
      if (text === null) return null
      writeFileInPlaceSync(path, text, { backup: false, retry: false })
      return path
    } catch {
      return null
    }
  })
}
