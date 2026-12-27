// The usage of the accounts, and its breakdown by session.
import type { IpcMain } from 'electron'
import { ACCOUNTS_MAX, cleanCommand, vendorCommand, type VendorId } from '@oyakata/core'
import { appWindows } from '../mainContext'
import { codexResetWho, isCodexAccount, spendCodexResetCredit } from '../codexResetCredit'
import { savedSettings } from '../appState'
import { readUsage } from '../usage'
import { startUsageReading, stopUsageReading, usageBreakdownNow } from '../usageBreakdown'
import { inFront } from '../viewers'
import { accountFolder } from './agentCheckIpc'

export function registerUsageIpc(ipcMain: IpcMain): void {
  // The usage breakdown by session: its records are read only while it is open.
  ipcMain.on('usage:breakdown-open', () => startUsageReading())
  ipcMain.on('usage:breakdown-close', () => stopUsageReading())
  ipcMain.handle('usage:breakdown', (_e, from: unknown) => usageBreakdownNow(from))
  // Only a press in one of the app's windows uses a reset: not a page in its browser, a phone or a command.
  ipcMain.handle('usage:codex-reset-who', (e, account: unknown) => (appWindows.get(e.sender.id) && isCodexAccount(account) ? codexResetWho(account || undefined) : null))
  ipcMain.handle('usage:codex-reset', (e, account: unknown, who: unknown, again: unknown) => {
    if (!appWindows.get(e.sender.id) || !isCodexAccount(account)) return 'failed'
    return spendCodexResetCredit(vendorCommand(savedSettings(), 'codex'), account || undefined, who, again)
  })
  ipcMain.handle('usage:read', (e, commands: unknown, force: unknown, refreshAgy: unknown, accounts: unknown, hidden: unknown) => {
    const clean: Partial<Record<VendorId, string>> = {}
    if (commands && typeof commands === 'object') {
      for (const [vendor, command] of Object.entries(commands)) {
        const c = cleanCommand(command)
        if (c) clean[vendor as VendorId] = c
      }
    }
    const folders: Partial<Record<VendorId, string[]>> = {}
    if (accounts && typeof accounts === 'object') {
      for (const [vendor, list] of Object.entries(accounts)) {
        if (Array.isArray(list)) folders[vendor as VendorId] = list.slice(0, ACCOUNTS_MAX).flatMap((f) => accountFolder(vendor as VendorId, f) ?? [])
      }
    }
    const window = appWindows.get(e.sender.id)
    return readUsage(clean, force === true, () => !!window && inFront(window.win), refreshAgy === true,
      accounts === undefined ? undefined : folders, Array.isArray(hidden) ? hidden : [])
  })
}
