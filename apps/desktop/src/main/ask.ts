// `oyakata ask` (see ask.ts in @oyakata/core): runs the vendor's own CLI once, in its print
// mode, changing no files, with the question on stdin, and gives back its answer.
//
// The command line is fixed and run by the shell the sessions use, so the command is found as it
// is there (an npm-installed CLI is a script the system cannot start by itself); the question
// never reaches the shell. The vendor's sign-in is its own: nothing of it is read here.

import { spawn, type ChildProcess } from 'node:child_process'
import { askCommand, askRefusal, sessionEnv, type AskRequest, type CliReply } from '@oyakata/core'

/** The most of a vendor's output kept: an answer longer than this is cut. */
const OUTPUT_MAX = 2 * 1024 * 1024

const recentAsks: { at: number; by: string }[] = []
const running = new Set<ChildProcess>()

/** Asks, from the session `by`, in `cwd` (a folder found to be there). */
export async function runAsk(request: AskRequest & { cwd: string }, by: string): Promise<CliReply> {
  const now = Date.now()
  const refusal = askRefusal(recentAsks, by, now)
  if (refusal) return { ok: false, message: refusal }
  recentAsks.splice(0, recentAsks.length, ...recentAsks.filter((r) => now - r.at < 60_000), { at: now, by })
  const command = askCommand(request.agent)
  const out = await run(command.line, command.input(request.question), request.cwd, request.timeoutS * 1000)
  if (out.timedOut) return { ok: false, message: `oyakata: ${request.agent} did not answer within ${request.timeoutS} seconds` }
  if (out.notFound) return { ok: false, message: `oyakata: ${request.agent} is not installed here (its command was not found)` }
  const read = command.answer(out.stdout)
  if ('answer' in read) return { ok: true, message: read.answer }
  const said = out.stderr.trim().split(/\r?\n/).slice(-3).join('\n')
  return { ok: false, message: `oyakata: ${request.agent}: ${read.error}${said ? `\n${said}` : ''}` }
}

/** Stops every question still waiting for an answer (the app is quitting). */
export function stopAsks(): void {
  for (const child of running) stopTree(child)
  running.clear()
}

function run(line: string, input: string, cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string; timedOut: boolean; notFound: boolean }> {
  const [file, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', line]]
      : [process.env.SHELL || '/bin/sh', ['-l', '-c', line]]
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    // The app's own variables are left out, as for the sessions (one that says it runs inside
    // another agent would change how the vendor's CLI behaves).
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...sessionEnv(process.env), NO_COLOR: '1' } })
    running.add(child)
    const timer = setTimeout(() => {
      timedOut = true
      stopTree(child)
    }, timeoutMs)
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      if (stdout.length < OUTPUT_MAX) stdout += d
    })
    child.stderr?.on('data', (d: string) => {
      if (stderr.length < OUTPUT_MAX) stderr += d
    })
    const done = (code: number | null) => {
      clearTimeout(timer)
      running.delete(child)
      const notFound = code !== 0 && /is not recognized as (the )?name of a cmdlet|CommandNotFoundException|command not found/i.test(stderr)
      resolve({ stdout, stderr, timedOut, notFound })
    }
    child.on('error', () => done(127))
    child.on('close', done)
    child.stdin?.on('error', () => {})
    child.stdin?.end(Buffer.from(input, 'utf8'))
  })
}

/** Stops a command and what it started (on Windows, the shell's children too). */
function stopTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on('error', () => {})
  else child.kill()
}
