// The version of the Claude Code a session starts, for the options only newer ones take (see
// claudeShowsThinking in core). Asked once for each program, and kept: it is asked again only
// after the app starts again, when an update may have come. One that gave no answer (a computer busy
// starting many sessions at once) is asked again after a while.

import { execFileHidden } from '../shared/hiddenChild.ts'
import { endsWithApp } from './hiddenRun.ts'

/** How long the answer is waited for: a session is not held up longer than this. */
const VERSION_WAIT_MS = 3_000
/** How long no answer is kept: sessions started together do not each wait for it. */
const NO_ANSWER_KEPT_MS = 60_000

const asked = new Map<string, { answer: Promise<string | null>; until: number }>()

/**
 * What `<file> <args…> --version` prints, or null when it gave no answer in time or failed (asked
 * again then once NO_ANSWER_KEPT_MS are over).
 */
export function claudeVersion(file: string, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): Promise<string | null> {
  const key = JSON.stringify([file, ...args])
  const kept = asked.get(key)
  if (kept && kept.until > Date.now()) return kept.answer
  const answer = new Promise<string | null>((resolve) => {
    // In the session's folder, as the session itself runs.
    const child = execFileHidden(file, [...args, '--version'], { env, cwd, timeout: VERSION_WAIT_MS, killSignal: 'SIGKILL' }, (error, stdout) => resolve(error ? null : stdout.trim() || null))
    // Asked as the app quits, it does not stay after it.
    endsWithApp(child, false)
  })
  const entry = { answer, until: Infinity }
  asked.set(key, entry)
  void answer.then((version) => {
    if (version === null) entry.until = Date.now() + NO_ANSWER_KEPT_MS
  })
  return answer
}
