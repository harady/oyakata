// A program the app speaks to through its input and output, beside a session and apart from it: an
// agent that answers a side question. It runs here, or on another machine (see src/host/farRun.ts).

import type { ChildProcess } from 'node:child_process'
import { killTree } from './childEnd.ts'

export interface PipedProgram {
  write(text: string): void
  /** Its input ends. */
  end(): void
  /** Ends it and what it started, when it still runs. */
  stop(): void
}

export interface PipedProgramEvents {
  /** What it prints on its error output comes as output too; unset, that is passed over. */
  errorsToo?: boolean
  output(text: string): void
  /** Once, with all it printed told before: its exit code, or null when it was stopped or never started. */
  ended(code: number | null): void
}

/** Starts one with `args` after its command, or throws when it cannot. */
export type StartPiped = (args: readonly string[], on: PipedProgramEvents) => PipedProgram

/** Once it has ended, how long its output is waited for: something it left running may hold that. */
const OUTPUT_MS = 500

/** `group`: it was started `detached` (see killTree). */
export function pipedProgram(child: ChildProcess, on: PipedProgramEvents, group = false): PipedProgram {
  let over = false
  const ended = (code: number | null): void => {
    if (over) return
    over = true
    on.ended(code)
  }
  child.once('error', () => ended(null))
  child.once('close', ended)
  child.once('exit', (code) => setTimeout(ended, OUTPUT_MS, code))
  if (on.errorsToo) child.stderr?.setEncoding('utf8').on('data', on.output)
  else child.stderr?.resume()
  child.stdout?.setEncoding('utf8').on('data', on.output)
  child.stdin?.on('error', () => {})
  return {
    write: (text) => void child.stdin?.write(text),
    end: () => void child.stdin?.end(),
    stop: () => {
      if (child.exitCode === null && child.signalCode === null) killTree(child, { group })
    },
  }
}
