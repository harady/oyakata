import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AGENT_ENDED_MARK, powershellLine, powershellWords } from '@oyakata/core'
import { execFileHidden } from '../shared/hiddenChild'
import { wordsCommand } from './pipeCommand'
import { startsShellAfter } from './sessionHost'

// How a session's program is started: in the user's shell, or with none waiting behind it.

// The Windows terminal backend skips the last folder on PATH. Use the system program
// for Windows PowerShell, including the terminal that offers to install an agent.
function windowsPowerShell(): string {
  const root = process.env.SystemRoot
  const file = root && join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return file && existsSync(file) ? file : 'powershell.exe'
}

/**
 * Starts the vendor CLI inside the user's shell, so PATH and shims resolve as in a terminal.
 * A plain shell session starts the shell chosen in the settings, when there is one.
 * `agentOnly`: a variable that is the agent's alone, taken from the shell left open after it.
 */
export function shellFor(command: string, chosen?: { file: string; args: string[] }, agentOnly?: string): { file: string; args: string[] } {
  if (!command && chosen?.file) {
    const file = process.platform === 'win32' && chosen.file.toLowerCase() === 'powershell.exe' ? windowsPowerShell() : chosen.file
    return { file, args: chosen.args }
  }
  // The shell stays open when the agent ends, and prints that it has (AGENT_ENDED_MARK), however
  // it ends (Ctrl+C included).
  const mark = AGENT_ENDED_MARK.slice(1, -1)
  if (process.platform === 'win32') {
    const args = ['-NoLogo']
    if (command) args.push('-NoExit', '-Command', `try { ${powershellLine(command)} } finally { ${agentOnly ? `${withoutVariable(agentOnly)}; ` : ''}[Console]::Write([char]27 + '${mark}' + [char]7) }`)
    return { file: windowsPowerShell(), args }
  }
  const sh = process.env.SHELL || '/bin/bash'
  return command ? { file: sh, args: ['-l', '-c', `${command}; printf '\\033${mark}\\007'; exec ${agentOnly ? `env -u ${agentOnly} ` : ''}${sh} -l`] } : { file: sh, args: ['-l'] }
}

const withoutVariable = (name: string): string => `Remove-Item Env:${name} -ErrorAction Ignore`

/** Checks for an installed WSL distribution without starting a distribution. */
export function hasWindowsWslShell(): Promise<boolean> {
  const root = process.platform === 'win32' ? process.env.SystemRoot : undefined
  if (!root) return Promise.resolve(false)
  return new Promise((done) => {
    execFileHidden(join(root, 'System32', 'wsl.exe'), ['--list', '--quiet'], { timeout: 4_000, maxBuffer: 64 * 1024, encoding: 'base64' }, (error, out) => {
      if (error) return done(false)
      const bytes = Buffer.from(out, 'base64')
      // Some Windows builds print the list as UTF-16 even when output is piped.
      done(bytes.toString(bytes.includes(0) ? 'utf16le' : 'utf8').trim().length > 0)
    })
  })
}

/**
 * On Windows, an agent started with no PowerShell waiting behind it, and PowerShell started in its
 * terminal once it ends (see HostSpawn.then): the same shell left open as with shellFor, without
 * the 75 MB or so of a PowerShell for every agent while it runs. Found as PowerShell finds it (on
 * PATH, with PATHEXT's endings; npm's .cmd files read for what they start), from the command's
 * words as PowerShell passes them. Null, for shellFor to run it in PowerShell as written: a
 * command beyond plain words (see powershellWords), a program not found there or not startable
 * so, and a session host of an earlier version, which starts no shell after. `agentOnly`: as for shellFor.
 */
export async function withoutShell(command: string, env: Record<string, string>, agentOnly?: string): Promise<{ file: string; args: string[]; then: { file: string; args: string[] } } | null> {
  if (process.platform !== 'win32' || !command) return null
  const words = powershellWords(command)
  if (!words) return null
  let started: { file: string; args: string[] }
  try {
    started = wordsCommand(words, { ...process.env, ...env })
  } catch {
    return null
  }
  if (!(await startsShellAfter())) return null
  return { ...started, then: { file: windowsPowerShell(), args: ['-NoLogo', ...(agentOnly ? ['-NoExit', '-Command', withoutVariable(agentOnly)] : [])] } }
}

/**
 * The Git Bash on this computer, found the way Claude Code finds it: the path it is told, then the
 * bin folder of a git.exe on PATH, then the default install folder. Null when there is none.
 */
export function findGitBash(): string | null {
  if (process.platform !== 'win32') return null
  const candidates = [process.env.CLAUDE_CODE_GIT_BASH_PATH ?? '']
  for (const dir of (process.env.PATH ?? '').split(';')) {
    if (existsSync(join(dir, 'git.exe'))) candidates.push(join(dir, '..', 'bin', 'bash.exe'), join(dir, '..', '..', 'bin', 'bash.exe'))
  }
  candidates.push(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'))
  const found = candidates.find((c) => c && existsSync(c))
  return found ? resolve(found) : null
}

/**
 * Whether Claude Code can run a POSIX status line script here. On Windows it
 * runs status lines in Git Bash.
 */
export function hasPosixShellForClaude(): boolean {
  return process.platform !== 'win32' || findGitBash() !== null
}
