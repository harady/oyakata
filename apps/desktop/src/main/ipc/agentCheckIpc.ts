import type { IpcMain } from 'electron'
import { homedir } from 'node:os'
import { cleanCommand, hasLaunchOptions, vendorCommand, type VendorId } from '@oyakata/core'
import { antigravityUpdate } from '../agyUpdate'
import { savedSettings } from '../appState'
import { checkAgent, defaultPermission, findCommands } from '../agentCheck'
import { isTestRun } from '../hiddenRun'
import { isFullPath } from '../pathChecks'
import { noteUsage } from '../telemetry'
import { refreshWindowsPath } from '../windowsPath'

export function registerAgentCheckIpc(ipcMain: IpcMain): void {
  ipcMain.handle('agent:antigravity-update', () => antigravityUpdate(vendorCommand(savedSettings(), 'antigravity')))
  // Which of the other agents' programs are here, all looked for at once.
  ipcMain.handle('agent:find', (_e, commands: unknown, force: unknown) => findCommands(Array.isArray(commands) ? commands.slice(0, 64) : [], force === true))
  ipcMain.handle('agent:check', async (_e, vendor: VendorId, command: unknown, force: boolean, cwd: unknown, light: unknown) => {
    // Asked again: it may have been installed since the app started.
    if (force === true && process.platform === 'win32' && !isTestRun()) await refreshWindowsPath()
    if (!hasLaunchOptions(vendor)) return { vendor, command: '', installed: null, signIn: 'unknown', models: [], defaults: {} }
    const folder = isFullPath(cwd) ? cwd : undefined
    const checked = await checkAgent(vendor, cleanCommand(command) ?? '', force, folder, light === true)
    if (checked.installed) noteUsage('setup_step', 'agent_found')
    return checked
  })
  // Where a terminal for setting an agent up starts when no folder is chosen yet.
  ipcMain.handle('agent:home-folder', () => homedir())
  ipcMain.handle('agent:default-permission', (_e, vendor: VendorId, cwd: unknown) =>
    hasLaunchOptions(vendor) && isFullPath(cwd) ? defaultPermission(vendor, cwd) : {},
  )
}
