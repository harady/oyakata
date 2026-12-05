import type { IpcMain } from 'electron'
import { mobileDevices, mobileStatus, newPairing, removeMobileDevice, startMobile, stopMobile, tailscaleServe, tailscaleState } from '../mobile'

/** `mobilePort` gives the port the phone's page is served on (see index.ts). */
export function registerMobileIpc(ipcMain: IpcMain, mobilePort: () => number): void {
  // The phone's page (see mobile.ts): opened only when asked, on this computer only.
  ipcMain.handle('mobile:open', (_e, open: unknown) => (open === true ? startMobile(mobilePort()) : (stopMobile(), mobileStatus())))
  ipcMain.handle('mobile:status', () => mobileStatus())
  ipcMain.handle('mobile:tailscale', () => tailscaleState())
  ipcMain.handle('mobile:serve', (_e, on: unknown) => tailscaleServe(on === true))
  ipcMain.handle('mobile:pair', () => newPairing())
  ipcMain.handle('mobile:devices', () => mobileDevices())
  ipcMain.handle('mobile:remove-device', (_e, id: unknown) => {
    if (typeof id === 'string') removeMobileDevice(id)
  })
}
