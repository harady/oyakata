import type { IpcMain } from 'electron'
import { savedSettings } from '../appState'
import { mobileDevices, mobileStatus, newPairing, removeMobileDevice, renameMobileDevice, startMobile, stopMobile, tailscaleServe, tailscaleState, unserveMobile } from '../mobile'
import { readPathAgain } from './agentCheckIpc'
import { relayNetworkBack, relayStatus, setRelay } from '../relay'

/** `mobilePort` gives the port the phone's page is served on (see index.ts). */
export function registerMobileIpc(ipcMain: IpcMain, mobilePort: () => number): void {
  ipcMain.on('machine:network-back', relayNetworkBack)
  // The phone's page (see mobile.ts): opened only when asked, on this computer only. The relay
  // (see relay.ts), where it is turned on, connects while the page is open.
  ipcMain.handle('mobile:open', async (_e, open: unknown) => {
    if (open !== true) {
      setRelay(false)
      stopMobile()
      await unserveMobile()
      return mobileStatus()
    }
    const status = await startMobile(mobilePort())
    if (status.open && savedSettings().mobileRelay === true) setRelay(true)
    return status
  })
  ipcMain.handle('mobile:status', () => mobileStatus())
  // Not found: perhaps installed since the app started, in a folder the PATH read then did not have.
  ipcMain.handle('mobile:tailscale', async () => {
    const state = await tailscaleState()
    if (state.installed) return state
    await readPathAgain()
    return tailscaleState()
  })
  ipcMain.handle('mobile:serve', (_e, on: unknown) => tailscaleServe(on === true))
  ipcMain.handle('mobile:pair', () => newPairing())
  ipcMain.handle('mobile:devices', () => mobileDevices())
  ipcMain.handle('mobile:remove-device', (_e, id: unknown) => {
    if (typeof id === 'string') removeMobileDevice(id)
  })
  ipcMain.handle('mobile:rename-device', (_e, id: unknown, name: unknown) => {
    if (typeof id === 'string' && typeof name === 'string') renameMobileDevice(id, name)
  })
  ipcMain.handle('relay:status', () => relayStatus())
  // The setting itself is saved by the page, as the phone's own is.
  ipcMain.handle('relay:use', (_e, on: unknown) => setRelay(on === true && mobileStatus().open))
}
