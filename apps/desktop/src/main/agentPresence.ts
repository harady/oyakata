import { isAbsolute } from 'node:path'
import { vendorById, type VendorId } from '@oyakata/core'
import { isTestRun, programOnPath } from './hiddenRun.ts'
import { takeLoginShellEnv } from './loginShellEnv.ts'

/** A file lookup cannot disprove a shell expression, an assignment, or a session-relative path. */
function plainProgram(command: string): boolean {
  const match = /^(?:"([^"]+)"|'([^']+)'|([^\s'"]+))(?:\s|$)/.exec(command.trim())
  const name = match?.[1] ?? match?.[2] ?? match?.[3]
  if (!name || /[$`;&|<>\r\n]/.test(command) || !/^[\w. /:\\-]+$/.test(name)) return false
  if (process.platform === 'win32' && (command.trim().startsWith("'") || /\.ps1$/i.test(name))) return false
  if (process.platform !== 'win32' && name.includes('\\')) return false
  return /[\\/]/.test(name) ? isAbsolute(name) : /^[\w.-]+$/.test(name) && name !== '.'
}

/**
 * Only a definite miss blocks starting. Wait for the same login shell as startup, even when
 * the window's shorter wait has elapsed. Never start an agent to decide whether it is here.
 */
export async function agentInstalled(
  vendor: VendorId, command: string, hidden = isTestRun(), pathReady = takeLoginShellEnv,
): Promise<boolean | null> {
  if (vendor === 'shell' || !command.trim() || (hidden && command === vendorById(vendor).command)) return null
  const pathKnown = await pathReady()
  const found = programOnPath(command, process.platform, process.env.PATH, process.env.PATHEXT)
  if (found !== false) return found
  if (!pathKnown || !plainProgram(command)) return null
  // PowerShell can also resolve a script beside the regular executables. Leave it to the
  // shell, without treating it as a program that can be run directly for a sign-in check.
  if (process.platform === 'win32' && programOnPath(command, 'win32', process.env.PATH, '.PS1') !== false) return null
  return false
}
