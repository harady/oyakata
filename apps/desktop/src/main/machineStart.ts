// One command started on another machine: a distribution of WSL on this computer, or a computer
// reached over SSH. What it reads and prints is its standard input and output here, as if it ran
// here: the session host of that machine is spoken to through them (see sessionHost.ts). How it
// is started is the only thing that differs between WSL and SSH.

import type { ChildProcess } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { usableMachineName, type Machine } from '@oyakata/core'
import { spawnHidden } from '../shared/hiddenChild'
import { isWindowsProgram } from './farWindows'

export type { Machine }

/** A command running on another machine. */
export interface MachineCommand {
  input: Writable
  output: Readable
  errors: Readable
  /** Once it has ended: its exit code (null when it was stopped), and why it could not start, if so. */
  ended: Promise<{ code: number | null; why?: string }>
  stop(): void
}

/**
 * A word as a POSIX shell reads it: in single quotes, and a single quote in it as '\''. A program of ours
 * on a Windows machine stays as it is: cmd, which that may have for its shell, knows no single quotes.
 */
export function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) || isWindowsProgram(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

/** A port of this computer, and the one there it leads to: `at` is the address of that machine's own its server listens at. */
export interface Forward {
  here: number
  there: number
  at: string
}

/**
 * The program that starts `command` on `machine`, and its arguments. WSL runs it as it is, with no
 * shell (`--exec`), and says what goes wrong in UTF-8 (see machineEnv). SSH gives the remote
 * computer's shell one line, every word quoted for it; it never asks anything (BatchMode: a key or
 * agent must be set up already), and says when the other side has gone quiet. `forward`: a port of
 * this computer, for its own programs only, that leads to one there as long as the command runs.
 */
export function machineArgs(machine: Machine, command: readonly string[], forward?: Forward): { file: string; args: string[] } {
  if (!command.length) throw new Error('No command to start')
  // Never read as one of the program's options, nor as more than one word.
  if (!usableMachineName(machine.name)) throw new Error('Not a name of a machine')
  if (machine.kind === 'wsl') return { file: 'wsl.exe', args: ['-d', machine.name, '--exec', ...command] }
  return {
    file: 'ssh',
    args: [
      '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
      // What the user's ssh settings say for the host runs nothing else, and forwards nothing: with
      // a port asked for it may, as ssh cannot clear theirs alone.
      '-o', 'RemoteCommand=none', ...(forward ? ['-o', 'ExitOnForwardFailure=no', '-L', `127.0.0.1:${forward.here}:${forward.at.includes(':') ? `[${forward.at}]` : forward.at}:${forward.there}`] : ['-o', 'ClearAllForwardings=yes']),
      '--', machine.name, command.map(shellWord).join(' '),
    ],
  }
}

/** What `wsl.exe` is started with: it writes its own words in UTF-16, unless told UTF-8. */
export function machineEnv(machine: Machine, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return machine.kind === 'wsl' ? { ...env, WSL_UTF8: '1' } : env
}

/** As startOn, for what the person did not ask for: ssh shows no window to ask for a passphrase in either. */
export const startQuietlyOn = (machine: Machine, command: readonly string[]): MachineCommand =>
  startOn(machine, command, (file, args, env) => spawnHidden(file, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, SSH_ASKPASS_REQUIRE: 'never' } }))

/** Starts `command` on `machine` (see machineArgs). */
export function startOn(
  machine: Machine, command: readonly string[],
  spawn: (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => ChildProcess = (file, args, env) => spawnHidden(file, args, { stdio: ['pipe', 'pipe', 'pipe'], env }),
  forward?: Forward,
): MachineCommand {
  const { file, args } = machineArgs(machine, command, forward)
  const child = spawn(file, args, machineEnv(machine))
  // Once all it printed has been read too (`exit` can come first).
  const ended = new Promise<{ code: number | null; why?: string }>((done) => {
    child.once('error', (e) => done({ code: null, why: e.message }))
    child.once('close', (code) => done({ code }))
  })
  return {
    input: child.stdin!,
    output: child.stdout!,
    errors: child.stderr!,
    ended,
    stop: () => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    },
  }
}
