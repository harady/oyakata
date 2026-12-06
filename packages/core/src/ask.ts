// `oyakata ask`: a question put to another vendor's agent from inside a session, with its answer
// printed, so an agent can ask the vendor that knows best.
//
// Each vendor's own CLI answers once in its print mode, unchanged and as installed, in its mode
// that changes no files (it may read them; Codex may still run commands that write nothing),
// whatever the asking session may do, and only in the asking session's folder or one inside it.
// The command line is fixed; the question goes in on stdin, so nothing in it is ever read by
// the shell that finds the command. The app never touches a vendor's sign-in.

import { vendorsWith } from './vendorAbilities.ts'

/** The vendors `oyakata ask` puts a question to. */
export const ASK_AGENTS = vendorsWith('ask')
export type AskAgent = (typeof ASK_AGENTS)[number]

export interface AskRequest {
  kind: 'ask'
  agent: AskAgent
  question: string
  /** The folder it is asked in: the session's own, or one inside it (checked before it is used); unset is the session's. */
  cwd?: string
  /** How long to wait for the answer, in seconds. */
  timeoutS: number
}

/** The longest question `oyakata ask` takes. */
export const ASK_QUESTION_MAX = 20000
export const ASK_TIMEOUT_DEFAULT_S = 600
export const ASK_TIMEOUT_MAX_S = 1800
/** How many questions may be asked in a minute: from one session, and from all. */
export const ASK_LIMITS = { perSession: 3, overall: 5, withinMs: 60_000 } as const

export const ASK_HELP = [
  '  ask --agent <codex|grok|antigravity> [options] <question>',
  '                            Ask another vendor\'s agent and print its answer. It may',
  '                            read files, never change them',
  '      --cwd <folder>        The folder it looks at: this session\'s (the default) or one inside it',
  `      --timeout <seconds>   How long to wait (default ${ASK_TIMEOUT_DEFAULT_S}, at most ${ASK_TIMEOUT_MAX_S})`,
]

/** Reads the words after `oyakata ask`: options first or anywhere, the rest is the question. */
export function parseAsk(rest: readonly string[]): AskRequest | { ok: false; message: string } {
  const usage = 'as in: oyakata ask --agent codex "How does the sandbox work?"'
  const given: Record<string, string> = {}
  const words: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    // After --, everything is the question (one that starts with -- itself).
    if (word === '--') {
      words.push(...rest.slice(i + 1))
      break
    }
    if (!word.startsWith('--')) {
      words.push(word)
      continue
    }
    const eq = word.indexOf('=')
    const flag = eq >= 0 ? word.slice(2, eq) : word.slice(2)
    if (!['agent', 'cwd', 'timeout', 'question'].includes(flag)) return { ok: false, message: `oyakata: unknown option "--${flag}" for ask; ${usage}` }
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return { ok: false, message: `oyakata: --${flag} needs a value, ${usage}` }
    if (given[flag] !== undefined) return { ok: false, message: `oyakata: give --${flag} once` }
    given[flag] = value
  }
  const agent = given.agent as AskAgent | undefined
  if (!agent || !ASK_AGENTS.includes(agent)) return { ok: false, message: `oyakata: give the agent with --agent (${ASK_AGENTS.join(', ')}), ${usage}` }
  if (given.question !== undefined && words.length) return { ok: false, message: 'oyakata: give the question once, either as words or after --question' }
  const question = (given.question ?? words.join(' ')).trim()
  if (!question) return { ok: false, message: `oyakata: give the question, ${usage}` }
  if (question.length > ASK_QUESTION_MAX) return { ok: false, message: `oyakata: the question is longer than ${ASK_QUESTION_MAX} characters` }
  let timeoutS = ASK_TIMEOUT_DEFAULT_S
  if (given.timeout !== undefined) {
    const n = Number(given.timeout)
    if (!/^\d+$/.test(given.timeout) || n < 1 || n > ASK_TIMEOUT_MAX_S) return { ok: false, message: `oyakata: --timeout is a number of seconds, 1 to ${ASK_TIMEOUT_MAX_S}` }
    timeoutS = n
  }
  const request: AskRequest = { kind: 'ask', agent, question, timeoutS }
  if (given.cwd !== undefined) {
    if (!given.cwd.trim() || /[\0\r\n]/.test(given.cwd)) return { ok: false, message: 'oyakata: --cwd needs a folder' }
    request.cwd = given.cwd
  }
  return request
}

/**
 * How a vendor is asked: the command line (fixed, run by the shell the sessions use, so the
 * command is found as it is there), what goes in on stdin, and how its answer is read.
 */
export interface AskCommand {
  line: string
  input: (question: string) => string
  answer: (stdout: string) => { answer: string } | { error: string }
}

const plain = (stdout: string) => {
  const answer = stdout.trim()
  return answer ? { answer } : { error: 'it gave no answer' }
}

export function askCommand(agent: AskAgent): AskCommand {
  switch (agent) {
    case 'codex':
      // `-` reads the prompt from stdin; the final message is all that goes to stdout.
      return { line: 'codex exec --sandbox read-only --skip-git-repo-check --color never -', input: (q) => q, answer: plain }
    case 'grok':
      // With no prompt after -p, the prompt is read from stdin.
      return { line: 'grok -p --permission-mode plan', input: (q) => q, answer: plain }
    case 'antigravity':
      // Its print mode takes stdin only as JSON lines; the answer is the result's response.
      return {
        line: 'agy --mode plan --input-format stream-json --output-format stream-json --print=""',
        input: (q) => `${JSON.stringify({ event: 'user', message: { role: 'user', content: [{ type: 'text', text: q }] } })}\n`,
        answer: readAgyAnswer,
      }
  }
}

/** The answer in Antigravity's stream of JSON lines: its result's response, or why there is none. */
export function readAgyAnswer(stdout: string): { answer: string } | { error: string } {
  for (const line of stdout.split(/\r?\n/).reverse()) {
    if (!line.trim().startsWith('{')) continue
    let event: { event?: unknown; result?: { status?: unknown; response?: unknown; error?: unknown; denied_actions?: unknown } }
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event.event !== 'result' || !event.result) continue
    const { status, response, error, denied_actions: denied } = event.result
    if (typeof response === 'string' && response.trim()) return { answer: response.trim() }
    if (status === 'ERROR' && typeof error === 'string' && error) return { error: error }
    if (Array.isArray(denied) && denied.length) return { error: 'it gave no answer: it wanted to do more than read, which is not allowed here' }
    return { error: 'it gave no answer' }
  }
  return { error: 'it gave no answer' }
}

/** Why another question may not be asked now (too many just now), or null when it may. */
export function askRefusal(recent: readonly { at: number; by: string }[], by: string, now: number): string | null {
  const lately = recent.filter((r) => now - r.at < ASK_LIMITS.withinMs)
  if (lately.filter((r) => r.by === by).length >= ASK_LIMITS.perSession) return `oyakata: this session has asked ${ASK_LIMITS.perSession} questions in the last minute; try again shortly`
  if (lately.length >= ASK_LIMITS.overall) return `oyakata: ${ASK_LIMITS.overall} questions were asked in the last minute; try again shortly`
  return null
}
