import type { IpcMain } from 'electron'
import { homedir } from 'node:os'
import { cleanCommand, hasLaunchOptions, offersUpdate, vendorCommand, type VendorId } from '@oyakata/core'
import { agentUpdate } from '../cliUpdate'
import { savedSettings } from '../appState'
import { checkAgent, defaultPermission, findCommands } from '../agentCheck'
import { isTestRun } from '../hiddenRun'
import { isFullPath } from '../pathChecks'
import { noteUsage } from '../telemetry'
import { refreshWindowsPath } from '../windowsPath'

export function registerAgentCheckIpc(ipcMain: IpcMain): void {
  // A newer release of an agent's program than the installed one, as its version: asked by the screens that show it.
  ipcMain.handle('agent:update', (_e, vendor: VendorId) => (typeof vendor === 'string' && offersUpdate(vendor) ? agentUpdate(vendor, vendorCommand(savedSettings(), vendor)) : null))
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
