import type { IpcMain } from 'electron'
import { isAbsolute } from 'node:path'
import { cleanCommand, hasLaunchOptions, type VendorId } from '@oyakata/core'
import { checkAgent, defaultPermission, findCommands } from '../agentCheck'

export function registerAgentCheckIpc(ipcMain: IpcMain): void {
  // Which of the other agents' programs are here, all looked for at once.
  ipcMain.handle('agent:find', (_e, commands: unknown, force: unknown) => findCommands(Array.isArray(commands) ? commands.slice(0, 64) : [], force === true))
  ipcMain.handle('agent:check', (_e, vendor: VendorId, command: unknown, force: boolean, cwd: unknown, light: unknown) => {
    if (!hasLaunchOptions(vendor)) return { vendor, command: '', installed: null, signIn: 'unknown', models: [], defaults: {} }
    const folder = typeof cwd === 'string' && isAbsolute(cwd) ? cwd : undefined
    return checkAgent(vendor, cleanCommand(command) ?? '', force, folder, light === true)
  })
  ipcMain.handle('agent:default-permission', (_e, vendor: VendorId, cwd: unknown) =>
    hasLaunchOptions(vendor) && typeof cwd === 'string' && isAbsolute(cwd) ? defaultPermission(vendor, cwd) : {},
  )
}
