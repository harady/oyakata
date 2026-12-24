// The part of the bridge (see index.ts) that is about other machines a session can run on.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { MachineProgress, MachinesApi } from '../shared/api'

export const machinesApi: MachinesApi = {
  listMachines: () => ipcRenderer.invoke('machines:list'),
  connectMachine: (machine, agreed) => ipcRenderer.invoke('machines:connect', machine, agreed),
  onMachineProgress: (listener) => {
    const handler = (_e: IpcRendererEvent, progress: MachineProgress) => listener(progress)
    ipcRenderer.on('machines:progress', handler)
    return () => ipcRenderer.removeListener('machines:progress', handler)
  },
  machineFolders: (machine, path) => ipcRenderer.invoke('machines:folders', machine, path),
  sendFilesThere: (sessionId, attachments, chat) => ipcRenderer.invoke('machines:send-files', sessionId, attachments, chat),
  machineAgent: (machine, vendor, force) => ipcRenderer.invoke('machines:agent', machine, vendor, force),
  machineSystem: (machine) => ipcRenderer.invoke('machines:system', machine),
  machinePort: (sessionId, address) => ipcRenderer.invoke('machines:port', sessionId, address),
  signInReturn: (sessionId, address) => ipcRenderer.invoke('machines:sign-in-return', sessionId, address),
  onMachineReplaced: (listener) => {
    const handler = (_e: IpcRendererEvent, machine: string) => listener(machine)
    ipcRenderer.on('machines:replaced', handler)
    return () => ipcRenderer.removeListener('machines:replaced', handler)
  },
  onMachinePortRefused: (listener) => {
    const handler = (_e: IpcRendererEvent, refused: { machine: string; port: number }) => listener(refused)
    ipcRenderer.on('machines:port-refused', handler)
    return () => ipcRenderer.removeListener('machines:port-refused', handler)
  },
}
