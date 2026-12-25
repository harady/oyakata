// The `run` job of the helper on another machine (see far.ts): runs a program there with its input
// and output led to the app, for a side question. What goes over the connection is a line of JSON each
// way, as a sign-in script there may print words of its own first. The program never outlives the
// connection.

import type { Readable } from 'node:stream'
import { wordsCommand } from '../main/pipeCommand'
import { eachLine, type FarRunInput, type FarRunJob, type FarRunOutput } from '../shared/farJobs'
import { spawnHidden } from '../shared/hiddenChild'
import { pipedProgram, type PipedProgram } from '../shared/pipedProgram'

/** A program told to end has this long before the helper ends without it. */
const END_MS = 2_000

/** Runs the program the first line of `input` names (FarRunJob), until it ends or `input` does. */
export function runProgram(input: Readable, say: (what: FarRunOutput) => void): Promise<void> {
  return new Promise((done) => {
    let program: PipedProgram | null = null
    let over = false
    const finish = (): void => {
      over = true
      done()
    }
    const fail = (err: unknown): void => {
      if (over) return
      say({ failed: err instanceof Error ? err.message : String(err) })
      program?.stop()
      finish()
    }
    const start = ({ words, cwd, env, errorsToo }: FarRunJob): PipedProgram => {
      const { file, args } = wordsCommand(words, env, process.platform, cwd)
      const group = process.platform !== 'win32'
      return pipedProgram(spawnHidden(file, args, { cwd, env, detached: group }), {
        errorsToo,
        output: (out) => over || say({ out }),
        ended: (code) => {
          if (over) return
          say({ ended: code })
          finish()
        },
      }, group)
    }
    const read = eachLine((line) => {
      if (over) return
      if (!program) return void (program = start(JSON.parse(line) as FarRunJob))
      const asked = JSON.parse(line) as FarRunInput
      if ('write' in asked) program.write(asked.write)
      else program.end()
    })
    input.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch (err) {
        fail(err)
      }
    })
    // The connection was cut, or the app wants no more of it.
    input.on('end', () => {
      if (over) return
      if (!program) return finish()
      program.stop()
      setTimeout(finish, END_MS)
    })
  })
}
