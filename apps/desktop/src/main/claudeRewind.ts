// A chat's files put back as they were before one of its messages, by Claude Code itself, where the
// chat is on another machine: Claude Code there kept them, so it is the one asked.

import { CLAUDE_FILE_CHECKPOINTS_ENV, folderTrustedHere, vendorStart } from '@oyakata/core'
import type { StartPiped } from '../shared/pipedProgram'
import { savedSettings } from './appState'
import { TRUST_FIRST } from './folderTrust'
import { machineSide } from './machineReady'
import type { Machine } from './machineStart'

const CUT_OFF = 'That machine is not connected, or was cut off before it answered. Look at the files again before you repeat this.'

/** What Claude Code said, and whether it ended well. `args`: see claudeRewindFilesArgs. */
export function rewoundBy(start: StartPiped, args: readonly string[], limitMs = 120_000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = ''
    const cutOff = (): void => resolve({ ok: false, output: CUT_OFF })
    // What it left as it was may be said on its error output.
    const program = start(args, {
      errorsToo: true,
      output: (text) => (output += text),
      ended: (code) => {
        clearTimeout(timer)
        if (code === null) cutOff()
        else resolve({ ok: code === 0, output: output.trim().slice(0, 2000) })
      },
    })
    const timer = setTimeout(() => {
      program.stop()
      cutOff()
    }, limitMs)
    program.end()
  })
}

/** `place`: the chat's folder as the app names it; `cwd`: its path on `machine`. */
export async function rewindFilesThere(machine: Machine, place: string, cwd: string, args: readonly string[]): Promise<{ ok: boolean; output: string }> {
  const { command } = vendorStart(savedSettings(), { vendor: 'claude', cwd: place })
  const start = await machineSide(machine, command, cwd, CLAUDE_FILE_CHECKPOINTS_ENV)
  if (!start) return { ok: false, output: CUT_OFF }
  // After its environment is known: a machine found to be another one is trusted anew.
  if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !folderTrustedHere(savedSettings(), place)) return { ok: false, output: TRUST_FIRST }
  return rewoundBy(start, args)
}
