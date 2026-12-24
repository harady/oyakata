// The part of the bridge (see index.ts) that is about the phone's page, its pairing and the ways to reach it.

import { ipcRenderer } from 'electron'
import type { PhoneApi, RelayStatus } from '../shared/api'

export const phoneApi: PhoneApi = {
  mobileOpen: (open) => ipcRenderer.invoke('mobile:open', open),
  phoneActs: () => ipcRenderer.invoke('phone:acts'),
  phoneActDone: (n, ok, why) => ipcRenderer.send('phone:act-done', n, ok, why),
  phoneMessageNotSent: (sessionId) => ipcRenderer.send('phone:message-not-sent', sessionId),
  limitSaid: (sessionId, limit) => ipcRenderer.send('limit:said', sessionId, limit),
  onPhoneActsWaiting: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('phone:acts-waiting', handler)
    return () => ipcRenderer.removeListener('phone:acts-waiting', handler)
  },
  mobileStatus: () => ipcRenderer.invoke('mobile:status'),
  tailscaleState: () => ipcRenderer.invoke('mobile:tailscale'),
  tailscaleServe: (on) => ipcRenderer.invoke('mobile:serve', on),
  mobilePair: () => ipcRenderer.invoke('mobile:pair'),
  mobileDevices: () => ipcRenderer.invoke('mobile:devices'),
  removeMobileDevice: (id) => ipcRenderer.invoke('mobile:remove-device', id),
  renameMobileDevice: (id, name) => ipcRenderer.invoke('mobile:rename-device', id, name),
  onMobileDevices: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('mobile:devices-changed', handler)
    return () => ipcRenderer.removeListener('mobile:devices-changed', handler)
  },
  relayStatus: () => ipcRenderer.invoke('relay:status'),
  relayUse: (on) => ipcRenderer.invoke('relay:use', on),
  onRelayStatus: (listener) => {
    const handler = (_e: unknown, status: RelayStatus) => listener(status)
    ipcRenderer.on('relay:status', handler)
    return () => ipcRenderer.removeListener('relay:status', handler)
  },
}
