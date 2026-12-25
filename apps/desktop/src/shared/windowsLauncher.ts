// Where the app puts the Windows launcher of the `oyakata` command (launcher/oyakata.cs), and what
// stands there when it cannot. No batch file ever does: cmd reads what a batch file is given as
// its own commands, even by one that ignores it, so part of a message could run.

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What PowerShell runs where there is no program: it says why and passes nothing on. (Without it,
 * PowerShell would hand the POSIX script of the same name to Windows to open.)
 */
export const LAUNCHER_MISSING_SCRIPT = [
  "[Console]::Error.WriteLine('oyakata: the command is not set up for PowerShell: Oyakata could not write its oyakata.exe (security software may have removed or blocked it). Restart Oyakata, or run the command from Git Bash.')",
  'exit 1',
  '',
].join('\r\n')

/**
 * Puts the launcher built with the app (`built`) in `dir`, whole or not at all, and takes away the
 * batch file earlier versions wrote there. One in use cannot be written over, and stays: it does
 * the same. Where there is none, PowerShell is given a script that says so. Returns whether the
 * program is there. Throws when the batch file cannot be taken away.
 */
export function installWindowsLauncher(dir: string, built: string): boolean {
  rmSync(join(dir, 'oyakata.cmd'), { force: true })
  const there = putProgram(join(dir, 'oyakata.exe'), built)
  // PowerShell runs a script before a program of the same name: only where there is no program.
  const script = join(dir, 'oyakata.ps1')
  if (there) rmSync(script, { force: true })
  else writeFileSync(script, LAUNCHER_MISSING_SCRIPT, 'utf8')
  return there
}

/**
 * Puts a program built with the app (`built`, in the app's archive, where Windows cannot start it) at
 * `path`, whole or not at all. One in use cannot be written over, and stays. Returns whether one is there.
 */
export function putProgram(path: string, built: string): boolean {
  const written = `${path}.new`
  try {
    const program = readFileSync(built)
    if (!existsSync(path) || !readFileSync(path).equals(program)) {
      // Whole or not at all: half a program in its place would leave no command.
      writeFileSync(written, program)
      renameSync(written, path)
    }
  } catch {
    try {
      rmSync(written, { force: true })
    } catch {
      // Left there, it is never run.
    }
  }
  return existsSync(path)
}
