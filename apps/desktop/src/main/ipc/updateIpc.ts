import type { IpcMain } from 'electron'
import { cleanFolder } from '@oyakata/core'
import { leaveSessionHost, sessionHostOutlivesUpdate, stopSessionHostAndWait } from '../sessionHost'
import { keepMailForNextStart } from '../sessionMail'
import { startUpdateAlone } from '../updateAloneHere'
import { checkForUpdates, downloadUpdate, readyToInstall, restartToUpdate, setInstallOnQuit, setUpdateChannel, setUpdateFolder, setUpdateMode, updateReady, updateStatus } from '../updater'

/**
 * Restarting to update leaves the session host running (see update:restart) for this long, for the
 * new version to take its sessions up; if none comes (the update failed), it ends with them.
 */
const UPDATE_HOST_WAIT_MS = 15 * 60_000

/** What restarting to update needs of index.ts: waiting for files being saved, and telling it the session host stays. */
export interface UpdateIpcDeps {
  quitAfterFileSaves: (quit: () => void) => void
  restartOnceEnded: (ending: Promise<unknown>, restart: () => void) => void
  hostStays: () => void
  /** The hosts of other machines stay, with their sessions, for the new version to take up. */
  farHostsStay: () => void
  /** The installer did not begin: the app starts again, with what was let go of for it. */
  startAgain: (version: string) => void
  HOST_END_WAIT_MS: number
}

export function registerUpdateIpc(ipcMain: IpcMain, { quitAfterFileSaves, restartOnceEnded, hostStays, farHostsStay, startAgain, HOST_END_WAIT_MS }: UpdateIpcDeps): void {
  let looking = false
  ipcMain.handle('update:status', () => updateStatus())
  // Whether restarting to update cuts no session off: the session host runs apart from the app's files.
  ipcMain.handle('update:keepsSessions', () => sessionHostOutlivesUpdate())
  ipcMain.on('update:restart', () => {
    if (!updateReady() || looking) return
    looking = true
    // Said in the top bar when it cannot be installed: the app stays then.
    void readyToInstall().catch(() => true).then((can) => {
      looking = false
      if (can && updateReady()) restart()
    })
  })
  const install = () => {
    const notBegun = restartToUpdate()
    if (notBegun) startAgain(notBegun)
  }
  const restart = () => {
    quitAfterFileSaves(() => {
      // Before the sessions are let go: what is held for them waits for the new version.
      keepMailForNextStart()
      // An update changes nothing on other machines: their hosts run on, whatever this one's does.
      farHostsStay()
      // The session host runs apart from the app's files: it stays, with its sessions, and the
      // new version takes them up. Otherwise it runs from the app's files, and ends before the
      // installer starts.
      if (sessionHostOutlivesUpdate()) {
        hostStays()
        restartOnceEnded(leaveSessionHost(UPDATE_HOST_WAIT_MS), install)
        return
      }
      restartOnceEnded(stopSessionHostAndWait(HOST_END_WAIT_MS), install)
    })
  }
  startUpdateAlone(restart)
  ipcMain.on('update:check', () => void checkForUpdates())
  ipcMain.on('update:download', () => void downloadUpdate())
  ipcMain.on('update:mode', (_e, mode: unknown) => {
    if (mode === 'download' || mode === 'notify' || mode === 'off') setUpdateMode(mode)
  })
  ipcMain.on('update:folder', (_e, folder: unknown) => setUpdateFolder(cleanFolder(folder)))
  ipcMain.on('update:installOnQuit', (_e, on: unknown) => setInstallOnQuit(on !== false))
  ipcMain.on('update:channel', (_e, channel: unknown) => setUpdateChannel(channel === 'latest' ? 'latest' : 'stable'))
}
