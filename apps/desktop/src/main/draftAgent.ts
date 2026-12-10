import { sessionEnv, vendorCommand } from '@oyakata/core'
import { withDeadline } from '../shared/childEnd'
import { canStart, runHidden } from './hiddenRun'
import { savedSettings } from './appState'

// Asks Claude Code once, with no tools, for a draft of some text. It is the person's own CLI, signed
// in as they signed it in, and the prompt goes to the same place a conversation of theirs goes.

const DEADLINE_MS = 120_000
const OUTPUT_LIMIT = 64_000
/** Listed as well as switched off by `--tools ""`, in case a tool the list does not know of is let through. */
const NO_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite'

export type DraftRun = { ok: true; text: string } | { ok: false; error: string }

let running = false

/** The answer of Claude Code to `prompt`, run in `cwd` below normal priority; one draft at a time. */
export function askClaudeOnce(prompt: string, cwd: string): Promise<DraftRun> {
  const command = vendorCommand(savedSettings(), 'claude')
  if (!command || !canStart(command)) return Promise.resolve({ ok: false, error: 'Claude Code was not found.' })
  if (running) return Promise.resolve({ ok: false, error: 'A draft is already being written.' })
  running = true
  return new Promise((resolve) => {
    let out = ''
    let err = ''
    const line = `${command} -p --output-format text --no-session-persistence --disable-slash-commands --strict-mcp-config --tools "" --disallowedTools ${NO_TOOLS}`
    // The prompt holds the person's changes: it is given as the command's input, not on its command line.
    const run = runHidden(line, { cwd, stdin: prompt, stderr: 'apart', background: true, env: { ...sessionEnv(process.env), NO_COLOR: '1' } })
    const deadline = withDeadline(DEADLINE_MS, () => run.kill())
    run.onData((chunk) => { if (out.length < OUTPUT_LIMIT) out += chunk.toString('utf8') })
    run.onErrorData((chunk) => { if (err.length < 4_000) err += chunk.toString('utf8') })
    run.onExit((code) => {
      deadline.cancel()
      running = false
      if (deadline.timedOut()) return resolve({ ok: false, error: 'Claude Code did not answer in time.' })
      if (code !== 0 || !out.trim()) {
        // Signed out is the one cause worth saying; the rest is given as it was said.
        return resolve({ ok: false, error: /log ?in|sign ?in|auth/i.test(err + out) ? 'Claude Code is not signed in.' : 'Claude Code could not write a draft.' })
      }
      resolve({ ok: true, text: out })
    })
  })
}
