// Runs an agent's own command (a sign-in check, a usage reading) without a window ever showing.
//
// On Windows a console program started by the app gets no console of its own (the app starts
// it hidden); a console program that one starts in turn (the CLI a shell starts, the binary a
// CLI's launcher starts) is then given a new console, and on current Windows a new console
// opens in the terminal app, which shows it: a window flashes up and goes. So the command runs
// in a pseudoconsole, as sessions do, which never has a window and which everything it starts
// shares. Its output does not come through the pseudoconsole (that draws a screen: tabs and long
// lines would not come back as written) but through named pipes, byte for byte: the command line
// redirects its input and output to them.
//
// Such a pipe lets every user account of the computer open it for reading, whatever its name (the
// names can be listed), and Node cannot narrow that. One that only reads from the command (its
// output) gives such a reader nothing; one that writes to it (its input) would. So input that is
// private is given whole (`stdin`) and read from a file in the user's own profile, which other
// accounts cannot open.
//
// Elsewhere, and for a command that needs neither, it is a plain child process.

import { killTree } from '../shared/childEnd.ts'
import { spawnHidden } from '../shared/hiddenChild.ts'
import type { ChildProcess } from 'node:child_process'
import { removeFolderSync } from './removeFolder.ts'
import { timed } from '../shared/slowCalls.ts'
import { randomBytes } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { EventEmitter } from 'node:events'
import { accessSync, constants, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { constants as os, homedir, setPriority } from 'node:os'
import { isAbsolute, join } from 'node:path'

export interface HiddenRun {
  /** What it wrote, as it comes (its errors too, unless kept apart). */
  onData(listener: (chunk: Buffer) => void): void
  /** What it wrote as errors, when kept apart (`stderr: 'apart'`). */
  onErrorData(listener: (chunk: Buffer) => void): void
  /** It ended: its exit code (null when stopped or not started). */
  onExit(listener: (code: number | null) => void): void
  /** Writes to its input (only when started with `input`). */
  write(text: string): void
  /** Closes its input: a command that reads until its input ends then ends. */
  end(): void
  kill(): void
}

/**
 * A screen check or a measurement: the app is driven by a test (`OYAKATA_HIDDEN`). It never runs
 * an agent's own command then, only a stand-in a test set in place of one: a test must not use
 * the user's subscriptions, and dozens of runs would start the real CLIs dozens of times.
 */
export function isTestRun(): boolean {
  return process.env.OYAKATA_HIDDEN === '1'
}

/**
 * Whether the program a command line starts with is here, looked for as the shell looks for it: as
 * written (a path), or in each folder of PATH; on Windows with each of PATHEXT's endings, elsewhere
 * as a file that may be run. (Elsewhere the PATH is the person's shell's: see loginShellEnv.ts. A
 * name only the shell's startup files define, an alias or a function, is not found.)
 *
 * On Windows a file counts only with one of PATHEXT's endings, as written or added. cmd.exe hands any
 * other file (a script such as `agent.ps1`, or a shim with no ending) to the shell's "open with",
 * which shows the empty "How do you want to open this file?" window instead of running it.
 */
export function canStart(commandLine: string, platform: NodeJS.Platform = process.platform, path = process.env.PATH, pathExt = process.env.PATHEXT): boolean {
  return programOnPath(commandLine, platform, path, pathExt) === true
}

/**
 * A program that cannot be inspected may still start. In particular, stat can give EACCES for
 * Windows app execution aliases. Keep looking in case a later folder has a regular executable.
 */
export function programOnPath(
  commandLine: string, platform: NodeJS.Platform, path: string | undefined, pathExt: string | undefined,
  isFile = (file: string) => statSync(file).isFile(),
): boolean | null {
  const windows = platform === 'win32'
  const line = commandLine.trim()
  const name = (windows ? /^"([^"]+)"/.exec(line)?.[1] : /^(["'])(.+?)\1/.exec(line)?.[2]) ?? line.split(/\s+/)[0]
  if (!name) return null
  let uncertain = false
  const runnable = (file: string) => {
    try {
      if (!isFile(file)) {
        uncertain = true
        return false
      }
      if (!windows) accessSync(file, constants.X_OK)
      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') uncertain = true
      return false
    }
  }
  const endings = windows ? (pathExt || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : []
  const suffixes = !windows || endings.some((e) => name.toLowerCase().endsWith(e.toLowerCase())) ? [''] : endings
  const found = (file: string) => suffixes.some((suffix) => runnable(file + suffix))
  if (windows ? /[\\/]/.test(name) : name.includes('/')) {
    if (found(windows ? name : name.replace(/^~(?=\/)/, homedir()))) return true
  } else {
    if (!path) return null
    for (const dir of path.split(windows ? ';' : ':')) {
      if (dir && found(join(windows ? dir.replace(/^"|"$/g, '') : dir, name))) return true
    }
  }
  return uncertain ? null : false
}

export interface HiddenRunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /**
   * Its input is given through `write`, as the run goes; otherwise it reads nothing. On Windows
   * another user account can read what goes this way: nothing private (see `stdin`).
   */
  input?: boolean
  /**
   * All of its input, known before it starts (`write` and `end` are then not for it). On Windows it
   * is read from a file in the user's own profile, removed when the run ends.
   */
  stdin?: string
  /** Its error output: with its output (a sign-in check reads both), apart, or left out (unset). */
  stderr?: boolean | 'apart'
  /**
   * The person wrote the line for this folder (a scheduled task's), and it runs as in a Command Prompt
   * opened there: on Windows, `build.bat` is the one in the folder. Other lines start programs on PATH only.
   */
  asInTerminal?: boolean
  /** Nobody waits for it: it, and what it starts, run below normal priority. */
  background?: boolean
}

function lowerPriority(pid: number | undefined): void {
  try {
    if (pid) setPriority(pid, os.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    // Ended already, or not allowed: it runs at the usual priority.
  }
}

/**
 * Starts `commandLine` in the shell the platform runs such lines with (cmd.exe on Windows, the
 * login shell elsewhere). The line is the user's own setting or a fixed one: it is not built
 * from anything the page or a file says.
 */
export function runHidden(commandLine: string, options: HiddenRunOptions = {}): HiddenRun {
  return process.platform === 'win32' ? runInPseudoconsole(commandLine, options) : runAsChild(commandLine, options)
}

/** The plain child processes running now, each with whether it leads a process group of its own (see stopHiddenRuns). */
const children = new Map<ChildProcess, boolean>()
/** The app has stopped them: one started after that is stopped at once. */
let stopped = false

/**
 * A command the app reads once and that has no reason to outlive it (a usage reading, a version),
 * started by the caller itself rather than by runHidden: stopped with the rest as the app quits, or
 * at once when it starts after that. `group`: it was started `detached`, leading a process group of
 * its own, which is ended as one.
 */
export function endsWithApp(child: ChildProcess, group: boolean): void {
  if (stopped) {
    killTree(child, { group })
    return
  }
  children.set(child, group)
  child.once('error', () => children.delete(child))
  child.once('close', () => children.delete(child))
}

/**
 * Stops every command still running, as the app quits. On Windows each ends with the app anyway
 * (its pseudoconsole goes with it); elsewhere one that does not end by itself (a stuck sign-in
 * check, a usage reading that does not end when its input closes) would stay after the app. One
 * the page asks for while the app goes on quitting is stopped as it starts.
 */
export function stopHiddenRuns(): void {
  stopped = true
  // Killed outright, with whatever they started (a wrapper's own programs): the app is going, and
  // a killed process group is gone at once, with nothing to wait for.
  for (const [child, group] of children) killTree(child, { group })
  children.clear()
}

/** The pseudoconsoles the app was not told the end of yet (Windows). */
const pseudoconsoles = new Set<{ kill(): void; told(): boolean }>()
/** Whether an agent's own command runs now (a question asked of an agent, a usage reading, a task's check). */
export function hiddenRunsGoing(): boolean {
  return children.size > 0 || [...pseudoconsoles].some((p) => !p.told())
}
/** The app is quitting: no more are started. */
let closing = false

/**
 * As the app quits, on Windows: stops the commands in pseudoconsoles, starts no more, and waits
 * until the app was told the end of each, at most `ms`. An app that went on quitting right after
 * stopping them ended in an abort now and then (0xc0000409): the word of an end seems to reach
 * node-pty while the app's JavaScript is taken down (as in microsoft/node-pty#951). Null when there
 * is none to wait for, as everywhere else.
 */
export function endPseudoconsoles(ms: number): Promise<void> | null {
  closing = true
  const left = () => {
    for (const p of pseudoconsoles) if (p.told()) pseudoconsoles.delete(p)
    return pseudoconsoles.size
  }
  if (!left()) return null
  for (const p of pseudoconsoles) p.kill()
  return new Promise((resolve) => {
    // Not by the clock, which may be set back meanwhile.
    const late = setTimeout(() => done(), ms)
    const looks = setInterval(() => left() || done(), 10)
    const done = () => {
      clearTimeout(late)
      clearInterval(looks)
      resolve()
    }
  })
}

function runAsChild(commandLine: string, options: HiddenRunOptions): HiddenRun {
  const events = new EventEmitter()
  const child = spawnHidden(process.env.SHELL || '/bin/sh', ['-l', '-c', `exec ${commandLine}`], {
    cwd: options.cwd,
    env: options.env,
    stdio: [options.input || options.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', options.stderr ? 'pipe' : 'ignore'],
    // Its own process group, ended as one (see killTree).
    detached: true,
  })
  if (options.stdin !== undefined) child.stdin?.end(options.stdin)
  if (options.background) lowerPriority(child.pid)
  child.stdout?.on('data', (d: Buffer) => events.emit('data', d))
  child.stderr?.on('data', (d: Buffer) => events.emit(options.stderr === 'apart' ? 'error-data' : 'data', d))
  endsWithApp(child, true)
  child.on('error', () => events.emit('exit', null))
  child.on('close', (code) => events.emit('exit', code))
  return {
    onData: (l) => void events.on('data', l),
    onErrorData: (l) => void events.on('error-data', l),
    onExit: (l) => void events.once('exit', l),
    write: (text) => void child.stdin?.write(text),
    end: () => void child.stdin?.end(),
    // SIGTERM: a CLI asked to end writes what it keeps first.
    kill: () => killTree(child, { signal: 'SIGTERM', group: true }),
  }
}

/**
 * The temporary folder inside the user's profile (Windows). Not `tmpdir()`: TEMP may point at a
 * folder every account can read.
 */
function ownTempFolder(): string {
  const folder = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Temp')
  mkdirSync(folder, { recursive: true })
  return folder
}

/**
 * The variables with which cmd.exe finds programs on PATH only, not in the folder it works in: that
 * one is not looked in first, nor through an entry of PATH that is relative to it (such as `.`).
 */
function startsFromPathOnly(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own: NodeJS.ProcessEnv = { NoDefaultCurrentDirectoryInExePath: '1', ...env }
  for (const key of Object.keys(own)) {
    if (key.toUpperCase() === 'PATH') own[key] = own[key]?.split(';').filter((folder) => isAbsolute(folder.replace(/^"|"$/g, ''))).join(';')
  }
  return own
}

function runInPseudoconsole(commandLine: string, options: HiddenRunOptions): HiddenRun {
  const events = new EventEmitter()
  const name = `\\\\.\\pipe\\oyakata-run-${process.pid}-${randomBytes(6).toString('hex')}`
  const servers: Server[] = []
  // Each that opens its input is given all of it.
  const inputs: Socket[] = []
  const given: string[] = []
  let closeInput = false
  let ended = false
  let exitCode: number | null = null
  let outputDone = false
  let processDone = false
  const streamed = options.input && options.stdin === undefined
  // The folder holding `stdin` while the command runs.
  let inputFolder: string | null = null
  const removeInput = () => {
    const folder = inputFolder
    if (!folder) return
    inputFolder = null
    try {
      removeFolderSync(folder)
    } catch {
      // A command being stopped still holds the file for a moment.
      void rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
    }
  }
  // Ends once both the command has ended and its output has all come.
  const finish = () => {
    if (ended || !processDone || !outputDone) return
    ended = true
    for (const s of servers) s.close()
    for (const socket of inputs) socket.destroy()
    removeInput()
    events.emit('exit', exitCode)
  }
  const listen = (suffix: string, onConnect: (socket: Socket) => void) => {
    const server = createServer(onConnect)
    server.on('error', () => {
      outputDone = true
      processDone = true
      finish()
    })
    server.listen(`${name}-${suffix}`)
    servers.push(server)
  }
  let opened = false
  // Errors apart come through a pipe of their own; the run ends once both are done.
  let errorsDone = options.stderr !== 'apart'
  listen('out', (socket) => {
    opened = true
    socket.on('data', (d: Buffer) => events.emit('data', d))
    socket.on('close', () => {
      outputDone = errorsDone
      outputClosed = true
      finish()
    })
  })
  let outputClosed = false
  if (options.stderr === 'apart') {
    listen('err', (socket) => {
      socket.on('data', (d: Buffer) => events.emit('error-data', d))
      socket.on('close', () => {
        errorsDone = true
        outputDone = outputClosed
        finish()
      })
    })
  }
  if (streamed) {
    listen('in', (socket) => {
      inputs.push(socket)
      socket.on('error', () => {})
      for (const text of given) socket.write(text)
      if (closeInput) socket.end()
    })
  }
  const errors = options.stderr === 'apart' ? ` 2> ${name}-err` : options.stderr ? ' 2>&1' : ' 2>NUL'
  // The file's path goes in a variable: cmd.exe does not expand a `%` the value holds again.
  const from = options.stdin !== undefined ? '"%OYAKATA_STDIN_FILE%"' : streamed ? `${name}-in` : 'NUL'
  const redirect = ` < ${from} > ${name}-out${errors}`
  let term: import('node-pty').IPty | null = null
  // Once: its pseudoconsole is closed by it, and is there until the program's end is told.
  let stopped = false
  const stop = () => {
    if (stopped || !term) return
    stopped = true
    try {
      term.kill()
    } catch {
      // Gone already.
    }
  }
  // Loaded when first needed: the main process starts no pseudoconsole otherwise.
  void import('node-pty')
    .then((pty) => {
      if (ended) return
      if (closing) {
        processDone = true
        outputDone = true
        return finish()
      }
      let env = options.env
      // cmd.exe, and a `.cmd` it runs, otherwise look in the folder they work in before PATH.
      if (!options.asInTerminal) env = startsFromPathOnly(env ?? process.env)
      if (options.stdin !== undefined) {
        inputFolder = mkdtempSync(join(ownTempFolder(), 'oyakata-in-'))
        const file = join(inputFolder, 'input')
        writeFileSync(file, options.stdin)
        env = { ...(env ?? process.env), OYAKATA_STDIN_FILE: file }
      }
      // Timed as other programs started are (hiddenChild.ts): making the pseudoconsole and starting
      // the program in it hold up the thread till they are done.
      term = timed(`starting ${programOf(commandLine)} in a pseudoconsole`, () => pty.spawn(process.env.ComSpec || 'cmd.exe', // As one command line: given a list, each part would be quoted again.
        `/d /s /c "${commandLine}${redirect}"`, {
        name: 'xterm',
        cols: 200,
        rows: 30,
        cwd: options.cwd,
        env: env as Record<string, string>,
      }))
      if (options.background) lowerPriority(term.pid)
      // Its own word of the end (onExit) comes a second after the program's, once all it drew is read.
      const own = term as unknown as { _agent?: { exitCode?: number } }
      const entry = { kill: stop, told: () => own._agent?.exitCode !== undefined }
      pseudoconsoles.add(entry)
      term.onExit(() => pseudoconsoles.delete(entry))
      // What it draws is not read: its output comes through the pipe.
      term.onData(() => {})
      term.onExit(({ exitCode: code }) => {
        exitCode = code
        processDone = true
        // A command line that never opened its output (it could not start) has none to wait for.
        setTimeout(() => {
          if (opened) return
          outputDone = true
          finish()
        }, 300)
        finish()
      })
    })
    .catch(() => {
      processDone = true
      outputDone = true
      finish()
    })
  return {
    onData: (l) => void events.on('data', l),
    onErrorData: (l) => void events.on('error-data', l),
    onExit: (l) => void events.once('exit', l),
    write: (text) => {
      given.push(text)
      for (const socket of inputs) if (socket.writable) socket.write(text)
    },
    end: () => {
      closeInput = true
      for (const socket of inputs) socket.end()
    },
    kill: () => {
      stop()
      processDone = true
      outputDone = true
      finish()
    },
  }
}

/** The name of the program a command line starts, for the log: nothing else of it. */
export const programOf = (commandLine: string): string =>
  (/^\s*(?:"([^"]+)"|(\S+))/.exec(commandLine)?.slice(1).find(Boolean) ?? 'a command').split(/[\\/]/).pop() || 'a command'
