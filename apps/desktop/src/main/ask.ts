// `oyakata ask` (see ask.ts in @oyakata/core): runs the vendor's own CLI once, in its print
// mode, changing no files, with the question on stdin, and gives back its answer.
//
// The command line is fixed and run by the shell the sessions use, so the command is found as it
// is there (an npm-installed CLI is a script the system cannot start by itself); the question
// never reaches the shell. The vendor's sign-in is its own: nothing of it is read here. It is asked with
// the account a session started from the same one would have (see accountStartedBy in @oyakata/core).

import { StringDecoder } from 'node:string_decoder'
import { withDeadline } from '../shared/childEnd'
import { accountGone, agentHere } from './agentHere'
import { appState } from './appState'
import { canStart, runHidden, type HiddenRun } from './hiddenRun'
import { accountStartedBy, askCommand, askRefusal, parseState, type AskRequest, type CliReply } from '@oyakata/core'

/** The most of a vendor's output kept: an answer longer than this is cut. */
const OUTPUT_MAX = 2 * 1024 * 1024

const recentAsks: { at: number; by: string }[] = []
const running = new Set<HiddenRun>()

/** Asks, from the session `by`, in `cwd` (a folder found to be there). */
export async function runAsk(request: AskRequest & { cwd: string }, by: string): Promise<CliReply> {
  const now = Date.now()
  const refusal = askRefusal(recentAsks, by, now)
  if (refusal) return { ok: false, message: refusal }
  recentAsks.splice(0, recentAsks.length, ...recentAsks.filter((r) => now - r.at < 60_000), { at: now, by })
  const state = parseState(appState())
  const asking = state?.sessions.find((s) => s.id === by)
  if (!state || !asking) return { ok: false, message: 'oyakata: this session is no longer in the app' }
  const account = accountStartedBy(state, asking, request.agent, request.cwd)
  if (accountGone(request.agent, account)) return { ok: false, message: `oyakata: ${request.agent} is not signed in to the account "${account!.name}"` }
  const { env } = agentHere(state.settings, request.agent, account)
  const command = askCommand(request.agent)
  const out = await run(command.line, command.input(request.question), request.cwd, env, request.timeoutS * 1000)
  if (out.timedOut) return { ok: false, message: `oyakata: ${request.agent} did not answer within ${request.timeoutS} seconds` }
  if (out.notFound) return { ok: false, message: `oyakata: ${request.agent} is not installed here (its command was not found)` }
  const read = command.answer(out.stdout)
  if ('answer' in read) return { ok: true, message: read.answer }
  const said = out.stderr.trim().split(/\r?\n/).slice(-3).join('\n')
  return { ok: false, message: `oyakata: ${request.agent}: ${read.error}${said ? `\n${said}` : ''}` }
}

/** Stops every question still waiting for an answer (the app is quitting). */
export function stopAsks(): void {
  for (const child of running) child.kill()
  running.clear()
}

function run(line: string, input: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ stdout: string; stderr: string; timedOut: boolean; notFound: boolean }> {
  // A program that is not here is not started (the shell would say so in the system's language).
  if (!canStart(line)) return Promise.resolve({ stdout: '', stderr: '', timedOut: false, notFound: true })
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    // No window shows, and the question is given whole, not through a pipe: it is private (see hiddenRun.ts).
    const child = runHidden(line, { cwd, stdin: input, stderr: 'apart', env: { ...env, NO_COLOR: '1' } })
    running.add(child)
    const deadline = withDeadline(timeoutMs, () => child.kill())
    // A character's bytes may come in two pieces.
    const out = new StringDecoder('utf8')
    const err = new StringDecoder('utf8')
    child.onData((d) => {
      if (stdout.length < OUTPUT_MAX) stdout += out.write(d)
    })
    child.onErrorData((d) => {
      if (stderr.length < OUTPUT_MAX) stderr += err.write(d)
    })
    child.onExit((code) => {
      deadline.cancel()
      running.delete(child)
      const notFound = code !== 0 && /is not recognized as (the )?name of a cmdlet|CommandNotFoundException|command not found/i.test(stderr)
      resolve({ stdout, stderr, timedOut: deadline.timedOut(), notFound })
    })
  })
}
