// The program and arguments that start a vendor's command without a shell (see pipeCommand.ts in
// core): the command the user set, found as their shell would find it.

import { readFileSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { cmdShimTarget, commandWords, npmCmdShimTarget } from '@oyakata/core'

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** A program on PATH (with PATHEXT's endings on Windows), or the path itself when one is given. */
function findProgram(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const windows = platform === 'win32'
  // On Windows a name with no ending is found with one of PATHEXT's, as the shell finds it: npm
  // puts a shell script with no ending beside its .cmd file, which Windows cannot run.
  const pathExt = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  const endings = !windows ? [''] : /\.[^\\/.]+$/.test(name) ? [''] : pathExt
  if (isAbsolute(name) || /[\\/]/.test(name)) return endings.map((e) => name + e).find(isFile) ?? null
  const folders = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  for (const folder of folders) {
    for (const e of endings) {
      const path = join(folder.replace(/^"|"$/g, ''), name + e)
      if (isFile(path)) return path
    }
  }
  return null
}

/**
 * How to start `command` directly. A Windows `.cmd` or `.bat` file is read: npm's starts a
 * script with Node (the one beside it, or on PATH) or a program, which is started instead.
 * Throws with a reason when the command cannot be started this way.
 */
export function pipeCommand(command: string, env: NodeJS.ProcessEnv): { file: string; args: string[] } {
  return wordsCommand(commandWords(command), env)
}

/**
 * Whether Windows starts a file itself, as a program: an `.exe` or `.com`. Anything else (a
 * PowerShell script, or a file PATHEXT names that runs by what it is opened with) needs the shell.
 */
const startsItself = (path: string, platform: NodeJS.Platform): boolean => platform !== 'win32' || /\.(exe|com)$/i.test(path)

/**
 * As pipeCommand, for a command already split into its program and arguments. `npmOnly`: a `.cmd`
 * is read only when it is npm's as a whole (see npmCmdShimTarget), as on another machine.
 */
export function wordsCommand(words: readonly string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, npmOnly = false): { file: string; args: string[] } {
  const [name, ...args] = words
  if (!name) throw new Error('No command to start')
  const program = findProgram(name, env, platform)
  if (!program) throw new Error(`${name} was not found`)
  if (!/\.(cmd|bat)$/i.test(program)) {
    if (!startsItself(program, platform)) throw new Error(`${program} cannot be started without a shell`)
    return { file: program, args }
  }
  const target = (npmOnly ? npmCmdShimTarget : cmdShimTarget)(readFileSync(program, 'utf8'))
  if (!target) throw new Error(`${program} cannot be started without a shell`)
  const folder = dirname(program)
  if ('program' in target) return { file: join(folder, target.program), args }
  const node = isFile(join(folder, 'node.exe')) ? join(folder, 'node.exe') : findProgram('node', env, platform)
  if (!node) throw new Error(`Node.js was not found, which runs ${program}. Install Node.js, then quit Oyakata completely and open it again.`)
  if (!startsItself(node, platform)) throw new Error(`${node} cannot be started without a shell, which runs ${program}`)
  return { file: node, args: [join(folder, target.script), ...args] }
}
