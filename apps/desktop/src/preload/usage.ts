// The part of the bridge (see index.ts) that is about subscription limits and usage.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { VendorUsage } from '@oyakata/core'
import type { UsageApi } from '../shared/api'

export const usageApi: UsageApi = {
  readUsage: (commands, force, refreshAgy, accounts, hidden) => ipcRenderer.invoke('usage:read', commands, force === true, refreshAgy === true, accounts, hidden),
  codexResetWho: (account) => ipcRenderer.invoke('usage:codex-reset-who', account),
  spendCodexResetCredit: (account, who, again) => ipcRenderer.invoke('usage:codex-reset', account, who, again),
  openUsageBreakdown: () => ipcRenderer.send('usage:breakdown-open'),
  closeUsageBreakdown: () => ipcRenderer.send('usage:breakdown-close'),
  usageBreakdown: (from) => ipcRenderer.invoke('usage:breakdown', from),
  onUsage: (listener) => {
    const handler = (_e: IpcRendererEvent, list: VendorUsage[]) => listener(list)
    ipcRenderer.on('usage:changed', handler)
    return () => ipcRenderer.removeListener('usage:changed', handler)
  },
}
