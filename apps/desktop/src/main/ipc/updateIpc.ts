import type { IpcMain } from 'electron'
import { cleanFolder } from '@oyakata/core'
import { leaveSessionHost, sessionHostOutlivesUpdate, stopSessionHostAndWait } from '../sessionHost'
import { keepMailForNextStart } from '../sessionMail'
import { checkForUpdates, restartToUpdate, setInstallOnQuit, setUpdateChannel, setUpdateFolder, updateReady, updateStatus } from '../updater'

/**
 * Restarting to update leaves the session host running (see update:restart) for this long, for the
 * new version to take its sessions up; if none comes (the update failed), it ends with them.
 */
const UPDATE_HOST_WAIT_MS = 15 * 60_000

/** What restarting to update needs of index.ts: waiting for files being saved, and telling it the session host stays. */
export interface UpdateIpcDeps {
  quitAfterFileSaves: (quit: () => void) => void
  endHiddenCommands: () => Promise<void> | null
  hostStays: () => void
  HOST_END_WAIT_MS: number
}

export function registerUpdateIpc(ipcMain: IpcMain, { quitAfterFileSaves, endHiddenCommands, hostStays, HOST_END_WAIT_MS }: UpdateIpcDeps): void {
  ipcMain.handle('update:status', () => updateStatus())
  // Whether restarting to update cuts no session off: the session host runs apart from the app's files.
  ipcMain.handle('update:keepsSessions', () => sessionHostOutlivesUpdate())
  ipcMain.on('update:restart', () => {
    if (!updateReady()) return
    quitAfterFileSaves(() => {
      // Before the sessions are let go: what is held for them waits for the new version.
      keepMailForNextStart()
      // Before the installer starts, as it waits for the app to be gone.
      const commandsEnded = endHiddenCommands()
      // The session host runs apart from the app's files: it stays, with its sessions, and the
      // new version takes them up. Otherwise it runs from the app's files, and ends before the
      // installer starts.
      if (sessionHostOutlivesUpdate()) {
        hostStays()
        void Promise.all([leaveSessionHost(UPDATE_HOST_WAIT_MS), commandsEnded]).then(() => restartToUpdate())
        return
      }
      void Promise.all([stopSessionHostAndWait(HOST_END_WAIT_MS), commandsEnded]).then(() => restartToUpdate())
    })
  })
  ipcMain.on('update:check', () => void checkForUpdates())
  ipcMain.on('update:folder', (_e, folder: unknown) => setUpdateFolder(cleanFolder(folder)))
  ipcMain.on('update:installOnQuit', (_e, on: unknown) => setInstallOnQuit(on !== false))
  ipcMain.on('update:channel', (_e, channel: unknown) => setUpdateChannel(channel === 'latest' ? 'latest' : 'stable'))
}
