// Where the copy of a conversation that answers a side question runs: beside the conversation, on
// this computer or on the machine its session is on.

import { commandWords } from '@oyakata/core'
import type { FarReady, StartFar } from './farParts'
import { eachLine, FAR_ANSWER, type FarRunInput, type FarRunJob, type FarRunOutput } from '../shared/farJobs'
import { spawnHidden } from '../shared/hiddenChild'
import { pipedProgram, type StartPiped } from '../shared/pipedProgram'
import { startAsSession } from '../shared/sessionPriority'
import { pipeCommand } from './pipeCommand'

/** On this computer: below normal priority unless turned off, as a session's agent is (see sessionPriority.ts). */
export function sideProgramHere(command: string, cwd: string, env: NodeJS.ProcessEnv): StartPiped {
  return (args, on) => {
    const program = pipeCommand(command, env, { args: [...args], cwd })
    return pipedProgram(startAsSession(() => spawnHidden(program.file, program.args, { cwd, env })), on)
  }
}

/** On a machine reached, by the helper sent there with the host. `cwd` and `env` are that machine's. */
export function sideProgramThere(start: StartFar, far: Pick<FarReady, 'helper'>, command: string, cwd: string, env: Record<string, string>): StartPiped {
  return (args, on) => {
    const program = start([...far.helper, 'run'])
    let over = false
    const ended = (code: number | null): void => {
      if (over) return
      over = true
      program.stop()
      on.ended(code)
    }
    const say = (what: FarRunJob | FarRunInput): void => void (over || program.input.write(`${JSON.stringify(what)}\n`))
    const read = eachLine((line) => {
      if (over || !line.startsWith(FAR_ANSWER)) return
      const said = JSON.parse(line.slice(FAR_ANSWER.length)) as FarRunOutput
      if ('out' in said) on.output(said.out)
      else ended('ended' in said ? said.ended : null)
    })
    program.input.on('error', () => {})
    program.errors.resume()
    program.output.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch {
        ended(null)
      }
    })
    void program.ended.then(() => ended(null))
    say({ words: [...commandWords(command), ...args], cwd, env, ...(on.errorsToo ? { errorsToo: true } : {}) })
    return {
      write: (text) => say({ write: text }),
      end: () => say({ end: true }),
      // Cut off, the helper ends what it runs.
      stop: () => {
        over = true
        program.stop()
      },
    }
  }
}
