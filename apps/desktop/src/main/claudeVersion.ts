// The version of the Claude Code a session starts, for the options only newer ones take (see
// claudeShowsThinking in core). Asked once for each program, and kept: it is asked again only
// after the app starts again, when an update may have come.

import { execFileHidden } from '../shared/hiddenChild'

/** How long the answer is waited for: a session is not held up longer than this. */
const VERSION_WAIT_MS = 3_000

const asked = new Map<string, Promise<string | null>>()

/**
 * What `<file> <args…> --version` prints, or null when it gave no answer in time or failed (it
 * is not asked again then, until the app starts again).
 */
export function claudeVersion(file: string, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): Promise<string | null> {
  const key = JSON.stringify([file, ...args])
  let answer = asked.get(key)
  if (!answer) {
    answer = new Promise((resolve) => {
      // In the session's folder, as the session itself runs.
      execFileHidden(file, [...args, '--version'], { env, cwd, timeout: VERSION_WAIT_MS, killSignal: 'SIGKILL' }, (error, stdout) => resolve(error ? null : stdout.trim() || null))
    })
    asked.set(key, answer)
  }
  return answer
}
