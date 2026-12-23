// The distributions of WSL on this computer that a session can run in: as `wsl.exe -l -v` lists
// them, those of WSL 2 only (WSL 1 runs no session host of its own), and not those of other
// programs (Docker Desktop's), which nobody works in.

import { usableMachineName } from '@oyakata/core'
import { execFileHidden } from '../shared/hiddenChild'

export interface WslDistribution {
  name: string
  /** Running now: one that is not starts first, which takes some seconds. */
  running: boolean
  /** The one `wsl.exe` starts when given none. */
  isDefault: boolean
}

/** Of other programs, never worked in. */
const NOT_FOR_WORK = /^docker-desktop(-data)?$/i

/**
 * Reads `wsl.exe -l -v`: a heading, then a line for each, the default one marked with `*`. Its heading
 * and states may be in the language of Windows, so the columns are read by where they stand. A state
 * other than the English "Running" is taken as not running, which only means a start may take
 * longer than said.
 */
export function parseWslList(text: string): WslDistribution[] {
  const out: WslDistribution[] = []
  for (const line of text.replace(/\0/g, '').split(/\r?\n/).slice(1)) {
    // A state may be more than one word ("Wird ausgeführt"); a name never is.
    const match = /^\s*(\*)?\s*(\S+)\s+(\S.*?)\s+(\d+)\s*$/.exec(line)
    if (!match) continue
    const [, star, name, state, version] = match
    if (version !== '2' || NOT_FOR_WORK.test(name!) || !usableMachineName(name!)) continue
    out.push({ name: name!, running: /^running$/i.test(state!), isDefault: star === '*' })
  }
  return out
}

/** The distributions a session can run in; none when WSL is not there (or not on Windows). */
export function wslDistributions(): Promise<WslDistribution[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  return new Promise((resolve) => {
    execFileHidden('wsl.exe', ['-l', '-v'], { env: { ...process.env, WSL_UTF8: '1' }, timeout: 15_000 }, (error, stdout) => {
      resolve(error ? [] : parseWslList(stdout))
    })
  })
}
