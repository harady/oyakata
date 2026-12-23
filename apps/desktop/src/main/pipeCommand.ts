// The program and arguments that start a vendor's command without a shell (see pipeCommand.ts in
// core): the command the user set, found as their shell would find it.

import { readFileSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { cmdShimTarget, commandWords } from '@oyakata/core'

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

/** The rest of a start: all the program is given after the command's own words, and the folder it runs in. */
export interface PipeStart {
  args: readonly string[]
  cwd: string
}

/**
 * How to start `command` directly. A Windows `.cmd` or `.bat` file is read: npm's starts a
 * script with Node (the one beside it, or on PATH) or a program, which is started instead.
 * With `start`, what is answered starts all of it, and a file that does more than that (one
 * written by hand) is run as it is, by cmd.exe. Throws with a reason when it cannot be started so.
 */
export function pipeCommand(command: string, env: NodeJS.ProcessEnv, start?: PipeStart): { file: string; args: string[] } {
  return wordsCommand([...commandWords(command), ...(start?.args ?? [])], env, process.platform, start?.cwd)
}

/**
 * Whether cmd.exe passes a word on to a command file, and that to its program, as it is. Node puts
 * one with a space, a tab or a quote in quotes, where cmd.exe takes these signs for themselves; but a
 * quote inside ends them. It reads `%` and `^` in quotes too, and a line ends at its break.
 */
const passesCmd = (word: string): boolean => !/[%^\r\n\0]/.test(word) && ((/[ \t]/.test(word) && !word.includes('"')) || !/[&|<>()]/.test(word))

/** `program` run by cmd.exe. With `call`, cmd.exe leaves the quotes of the line as they are. */
function byCmd(program: string, args: string[], env: NodeJS.ProcessEnv, cwd: string): { file: string; args: string[] } {
  // From a network folder, cmd.exe goes to the Windows folder and starts the program there.
  if (/^[\\/]{2}/.test(cwd)) throw new Error(`${program} cannot be run in a network folder without a shell. Start it in a terminal instead.`)
  if (![program, ...args].every(passesCmd)) throw new Error(`${program} cannot be started without a shell. Start it in a terminal instead.`)
  return { file: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/c', 'call', program, ...args] }
}

/**
 * Whether Windows starts a file itself, as a program: an `.exe` or `.com`. Anything else (a
 * PowerShell script, or a file PATHEXT names that runs by what it is opened with) needs the shell.
 */
const startsItself = (path: string, platform: NodeJS.Platform): boolean => platform !== 'win32' || /\.(exe|com)$/i.test(path)

/**
 * As pipeCommand, for a command already split into its program and arguments. With `cwd`, the
 * folder it runs in, they are all it is given, and cmd.exe may run a command file.
 */
export function wordsCommand(words: readonly string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, cwd?: string): { file: string; args: string[] } {
  const [name, ...args] = words
  if (!name) throw new Error('No command to start')
  const program = findProgram(name, env, platform)
  if (!program) throw new Error(`${name} was not found`)
  if (!/\.(cmd|bat)$/i.test(program)) {
    if (!startsItself(program, platform)) throw new Error(`${program} cannot be started without a shell`)
    return { file: program, args }
  }
  const target = cmdShimTarget(readFileSync(program, 'utf8'))
  if (!target && cwd !== undefined) return byCmd(program, args, env, cwd)
  if (!target) throw new Error(`${program} cannot be started without a shell`)
  const folder = dirname(program)
  if ('program' in target) return { file: join(folder, target.program), args }
  const node = isFile(join(folder, 'node.exe')) ? join(folder, 'node.exe') : findProgram('node', env, platform)
  if (!node) throw new Error(`Node.js was not found, which runs ${program}. Install Node.js, then quit Oyakata completely and open it again.`)
  if (!startsItself(node, platform)) throw new Error(`${node} cannot be started without a shell, which runs ${program}`)
  return { file: node, args: [...(target.options ?? []), join(folder, target.script), ...args] }
}
