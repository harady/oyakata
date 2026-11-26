// Updates for the installed app, from GitHub Releases (electron-updater).
//
// - The installed app checks at launch and every few hours, and downloads a
//   newer version in the background.
// - It never restarts on its own: the update is installed when the user quits
//   Oyakata, or when they choose "Restart to update". Sessions resume after
//   the restart from their vendor conversation IDs.
// - Development builds never check.
// - OYAKATA_UPDATE_URL points the check at another server that serves
//   electron-builder's `latest.yml` and installer (for testing or self-hosting).

import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '../shared/api'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

let status: UpdateStatus = { kind: 'none' }

export function updateStatus(): UpdateStatus {
  return status
}

export function startUpdater(notify: (status: UpdateStatus) => void): void {
  if (!app.isPackaged) return
  const set = (next: UpdateStatus): void => {
    status = next
    notify(next)
  }
  const url = process.env.OYAKATA_UPDATE_URL
  if (url) autoUpdater.setFeedURL({ provider: 'generic', url })
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('download-progress', (p) => {
    if (status.kind !== 'ready') set({ kind: 'downloading', percent: Math.round(p.percent) })
  })
  autoUpdater.on('update-downloaded', (info) => set({ kind: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => {
    // No network, no release yet, or a private repository: try again later.
    console.error('Update check failed:', err.message)
    if (status.kind === 'downloading') set({ kind: 'none' })
  })
  const check = (): void => {
    if (status.kind === 'ready') return
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.error('Update check failed:', err instanceof Error ? err.message : String(err))
    })
  }
  check()
  setInterval(check, CHECK_EVERY_MS).unref()
}

/** Quits, installs the downloaded update and starts the new version. */
export function restartToUpdate(): void {
  if (status.kind !== 'ready') return
  autoUpdater.quitAndInstall(true, true)
}
