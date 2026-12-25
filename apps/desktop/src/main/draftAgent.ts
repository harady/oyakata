import { mkdtempSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionEnv, vendorCommand } from '@oyakata/core'
import { withDeadline } from '../shared/childEnd'
import { canStart, runHidden } from './hiddenRun'
import { savedSettings } from './appState'

// Asks the session's agent once for a draft of some text, through its own CLI, with the account of
// the session: the prompt goes to the same place a conversation of theirs goes. The agent
// is asked to write, not to act: Claude Code runs with no tools, Codex in its read-only sandbox.

const DEADLINE_MS = 120_000
const OUTPUT_LIMIT = 64_000
/** Listed as well as switched off by `--tools ""`, in case a tool the list does not know of is let through. */
const NO_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite'

/** The agents that write drafts, by the name the person knows them by. */
export const DRAFT_AGENTS = { claude: 'Claude Code', codex: 'Codex' } as const
export type DraftAgent = keyof typeof DRAFT_AGENTS

export function isDraftAgent(vendor: string | undefined): vendor is DraftAgent {
  return vendor === 'claude' || vendor === 'codex'
}

export type DraftRun = { ok: true; text: string } | { ok: false; error: string }

/**
 * The command line that asks `agent` once, its prompt given as input. Codex writes its last
 * message to `answerFile`: its output also carries what it did on the way, and on Windows a
 * console's output is not the answer alone.
 */
export function draftCommandLine(agent: DraftAgent, command: string, answerFile: string): string {
  if (agent === 'claude') {
    return `${command} -p --output-format text --no-session-persistence --disable-slash-commands --strict-mcp-config --tools "" --disallowedTools ${NO_TOOLS}`
  }
  // `-` reads the prompt from the input. Low reasoning effort: a draft is short, and it is waited for.
  return `${command} exec --ephemeral --skip-git-repo-check --sandbox read-only --color never -c model_reasoning_effort=low --output-last-message "${answerFile}" -`
}

let running = false

/** The answer of `agent` to `prompt`, run in `cwd` below normal priority; one draft at a time. `env`: what its session is started with (see vendorEnv). */
export function askAgentOnce(agent: DraftAgent, prompt: string, cwd: string, env: Record<string, string>): Promise<DraftRun> {
  const name = DRAFT_AGENTS[agent]
  const command = vendorCommand(savedSettings(), agent)
  if (!command || !canStart(command)) return Promise.resolve({ ok: false, error: `${name} was not found.` })
  if (running) return Promise.resolve({ ok: false, error: 'A draft is already being written.' })
  // The answer is about the person's changes: it is written in a folder only they can open.
  let folder = ''
  try {
    if (agent !== 'claude') folder = mkdtempSync(join(tmpdir(), 'oyakata-draft-'))
  } catch {
    return Promise.resolve({ ok: false, error: `${name} could not write a draft.` })
  }
  const answerFile = join(folder, 'answer.txt')
  running = true
  return new Promise<DraftRun>((resolve) => {
    let out = ''
    let err = ''
    // The prompt holds the person's changes: it is given as the command's input, not on its command line.
    const run = runHidden(draftCommandLine(agent, command, answerFile), { cwd, stdin: prompt, stderr: 'apart', background: true, env: { ...sessionEnv(process.env), ...env, NO_COLOR: '1' } })
    const deadline = withDeadline(DEADLINE_MS, () => run.kill())
    run.onData((chunk) => { if (out.length < OUTPUT_LIMIT) out += chunk.toString('utf8') })
    run.onErrorData((chunk) => { if (err.length < 4_000) err += chunk.toString('utf8') })
    run.onExit((code) => {
      deadline.cancel()
      void (async () => {
        const answer = agent === 'claude' ? out : await readFile(answerFile, 'utf8').then((text) => text.slice(0, OUTPUT_LIMIT), () => '')
        if (deadline.timedOut()) return resolve({ ok: false, error: `${name} did not answer in time.` })
        if (code !== 0 || !answer.trim()) {
          // Signed out is the one cause worth saying; the rest is given as it was said.
          return resolve({ ok: false, error: /log ?in|sign ?in|auth/i.test(err + out) ? `${name} is not signed in.` : `${name} could not write a draft.` })
        }
        resolve({ ok: true, text: answer })
      })()
    })
  }).finally(() => {
    running = false
    if (folder) void rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  })
}
