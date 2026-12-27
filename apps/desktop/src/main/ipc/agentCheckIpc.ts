import type { IpcMain } from 'electron'
import { homedir } from 'node:os'
import { builtInModels, cleanCommand, hasAccounts, hasLaunchOptions, isHere, offersUpdate, vendorCommand, type VendorId } from '@oyakata/core'
import { agentUpdate } from '../cliUpdate'
import { savedSettings } from '../appState'
import { checkAgent, defaultPermission, findCommands } from '../agentCheck'
import { agentInstalled } from '../agentPresence'
import { codexModelsThere } from '../farCodexModels'
import { isTestRun } from '../hiddenRun'
import { machinePlace } from '../machineSessions'
import { isFullPath } from '../pathChecks'
import { noteUsage } from '../telemetry'
import { makeAccountFolder } from '../vendorHome'
import { refreshWindowsPath } from '../windowsPath'
import { renewLoginShellPath } from '../loginShellEnv'

/** The folder of the account asked about. One just added may be asked about before the state with it arrives here. */
export function accountFolder(vendor: VendorId, folder: unknown): string | undefined {
  if (!hasAccounts(vendor) || !isFullPath(folder)) return undefined
  makeAccountFolder(folder)
  return folder
}

/** Asked to look again: a program installed since may be where the PATH read before did not reach. */
async function readPathAgain(): Promise<void> {
  if (isTestRun()) return
  if (process.platform === 'win32') await refreshWindowsPath()
  else await renewLoginShellPath()
}

export function registerAgentCheckIpc(ipcMain: IpcMain): void {
  // A newer release of an agent's program than the installed one, as its version: asked by the screens that show it.
  ipcMain.handle('agent:update', (_e, vendor: VendorId) => (typeof vendor === 'string' && offersUpdate(vendor) ? agentUpdate(vendor, vendorCommand(savedSettings(), vendor)) : null))
  // Which of the other agents' programs are here, all looked for at once.
  ipcMain.handle('agent:find', async (_e, commands: unknown, force: unknown) => {
    if (force === true) await readPathAgain()
    return findCommands(Array.isArray(commands) ? commands.slice(0, 64) : [], force === true)
  })
  // A launch must not depend on a cached sign-in check or start a CLI just to test it.
  ipcMain.handle('agent:missing', async (_e, vendor: VendorId, raw: unknown, refresh: boolean) => {
    const command = cleanCommand(raw)
    if (!command || vendor === 'shell' || typeof vendor !== 'string') return false
    if (refresh) await readPathAgain()
    return (await agentInstalled(vendor, command)) === false
  })
  ipcMain.handle('agent:check', async (_e, vendor: VendorId, command: unknown, force: boolean, cwd: unknown, light: unknown, account: unknown) => {
    // Asked again: it may have been installed since the app started.
    if (force === true) await readPathAgain()
    const unknown = { vendor, command: '', installed: null, signIn: 'unknown', models: [], defaults: {} }
    if (!hasLaunchOptions(vendor)) return unknown
    // Nor for a folder of another machine: this computer's program says nothing of the one there. But
    // the names every Claude Code takes for the newest of each family are its own there too, and Codex
    // there lists its models when it is asked.
    if (typeof cwd === 'string' && !isHere(cwd)) {
      const there = vendor === 'codex' && light !== true ? machinePlace(cwd) : null
      return { ...unknown, ...(there ? await codexModelsThere(there.machine, there.path, cleanCommand(command) || vendorCommand(savedSettings(), vendor), force === true) : { models: builtInModels(vendor) }) }
    }
    const folder = isFullPath(cwd) ? cwd : undefined
    const checked = await checkAgent(vendor, cleanCommand(command) ?? '', force, folder, light === true, accountFolder(vendor, account))
    if (checked.installed) noteUsage('setup_step', 'agent_found')
    return checked
  })
  // Where a terminal for setting an agent up starts when no folder is chosen yet.
  ipcMain.handle('agent:home-folder', () => homedir())
  ipcMain.handle('agent:default-permission', (_e, vendor: VendorId, cwd: unknown, account: unknown) =>
    hasLaunchOptions(vendor) && isFullPath(cwd) ? defaultPermission(vendor, cwd, accountFolder(vendor, account)) : {},
  )
}
