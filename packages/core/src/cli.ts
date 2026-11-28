// The `oyakata` command that agents (and people) run inside a session.
//
// Every session gets `OYAKATA_SESSION_ID` and `OYAKATA_CLI_URL` in its
// environment, and a folder on its PATH with a small launcher (see
// `cliLauncherFiles`). The launcher runs `CLI_SCRIPT` with the app's own
// runtime, which posts the arguments to the app; the app parses them here and
// answers with the text to print.

import type { AppState, Workbench } from './index.ts'
import { sessionsInLayout } from './layout.ts'

export const CLI_SESSION_VAR = 'OYAKATA_SESSION_ID'
export const CLI_URL_VAR = 'OYAKATA_CLI_URL'

export type CliRequest = { kind: 'session-rename'; name: string } | { kind: 'workbench-rename'; name: string }

/** What the command prints, and whether it succeeded. */
export interface CliReply {
  ok: boolean
  message: string
}

/** Longest name the command accepts, so a runaway argument cannot fill the tab bar. */
export const CLI_MAX_NAME = 200

export const CLI_HELP = [
  'Usage: oyakata <command>',
  '',
  'Commands:',
  '  session rename <name>     Rename the session this command runs in',
  '  workbench rename <name>   Rename the workbench that shows this session',
  '                            (the one on screen, if it shows the session)',
  '  help                      Show this help',
  '',
  'The name can also be given as --name <name>.',
].join('\n')

/** Reads `oyakata <args>`. Returns a reply to print at once, or a request for the app. */
export function parseCliArgs(args: readonly unknown[]): CliRequest | CliReply {
  const words = args.filter((a): a is string => typeof a === 'string')
  if (words.length !== args.length) return { ok: false, message: 'oyakata: arguments must be text' }
  const [target, action, ...rest] = words
  if (!target || target === 'help' || target === '--help' || target === '-h') return { ok: true, message: CLI_HELP }
  if ((target !== 'session' && target !== 'workbench') || action !== 'rename') {
    return { ok: false, message: `oyakata: unknown command "${words.join(' ')}"\n\n${CLI_HELP}` }
  }
  const name = nameFrom(rest)
  if (name === null) return { ok: false, message: `oyakata: give the new name, as in: oyakata ${target} rename "New name"` }
  if (name.length > CLI_MAX_NAME) return { ok: false, message: `oyakata: the name is longer than ${CLI_MAX_NAME} characters` }
  return { kind: target === 'session' ? 'session-rename' : 'workbench-rename', name }
}

/** The name from `<name words…>` or `--name <name>` / `--name=<name>`. Null when it is empty. */
function nameFrom(rest: string[]): string | null {
  let words = rest
  const flag = rest.findIndex((w) => w === '--name' || w.startsWith('--name='))
  if (flag >= 0) {
    const word = rest[flag]!
    words = word === '--name' ? rest.slice(flag + 1, flag + 2) : [word.slice('--name='.length)]
  }
  // Line breaks would not fit on a tab.
  const name = words.join(' ').replace(/\s+/g, ' ').trim()
  return name ? name : null
}

/**
 * The workbench a session's command acts on: the one on screen when it shows
 * the session, otherwise the first one that does. Null when none shows it.
 */
export function workbenchForSession(state: AppState, sessionId: string): Workbench | null {
  const active = state.workbenches.find((w) => w.id === state.activeWorkbenchId)
  if (active && sessionsInLayout(active.layout).includes(sessionId)) return active
  return state.workbenches.find((w) => sessionsInLayout(w.layout).includes(sessionId)) ?? null
}

/** Applies a request from a session to the app state. */
export function applyCliRequest(state: AppState, sessionId: string, request: CliRequest, now: number): { state: AppState; reply: CliReply } {
  const session = state.sessions.find((s) => s.id === sessionId)
  if (!session) return { state, reply: { ok: false, message: 'oyakata: this session is no longer in the app' } }
  if (request.kind === 'session-rename') {
    // Later than any earlier `/rename`, so this name stays until the next one.
    const next = { ...state, sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, title: request.name, titleSince: now } : s)) }
    return { state: next, reply: { ok: true, message: `Renamed the session to "${request.name}"` } }
  }
  const wb = workbenchForSession(state, sessionId)
  if (!wb) return { state, reply: { ok: false, message: 'oyakata: no workbench shows this session' } }
  const next = { ...state, workbenches: state.workbenches.map((w) => (w.id === wb.id ? { ...w, name: request.name } : w)) }
  return { state: next, reply: { ok: true, message: `Renamed the workbench "${wb.name}" to "${request.name}"` } }
}

/**
 * The script the launcher runs with the app's runtime (Node). It posts the
 * arguments to the app and prints the reply. Plain CommonJS, no dependencies.
 */
export const CLI_SCRIPT = `'use strict'
const http = require('node:http')
const url = process.env.${CLI_URL_VAR}
const session = process.env.${CLI_SESSION_VAR}
const fail = (message) => {
  process.stderr.write(message + '\\n')
  process.exit(1)
}
if (!url || !session) fail('oyakata: run this inside a session started by Oyakata')
const body = JSON.stringify({ session, args: process.argv.slice(2) })
const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 10000 }, (res) => {
  let text = ''
  res.setEncoding('utf8')
  res.on('data', (chunk) => (text += chunk))
  res.on('end', () => {
    let reply
    try {
      reply = JSON.parse(text)
    } catch {
      fail('oyakata: unexpected reply from the app (HTTP ' + res.statusCode + ')')
    }
    if (!reply.ok) fail(String(reply.message))
    process.stdout.write(String(reply.message) + '\\n')
  })
})
req.on('timeout', () => req.destroy(new Error('timed out')))
req.on('error', (err) => fail('oyakata: cannot reach the app (' + err.message + '). Is Oyakata still running?'))
req.end(body)
`

/**
 * The launcher files for the folder put on each session's PATH: \`oyakata\`
 * for POSIX shells (also Git Bash on Windows) and \`oyakata.cmd\` for Windows
 * shells. \`runtime\` is the app's executable, run as Node through
 * ELECTRON_RUN_AS_NODE; \`script\` is where \`CLI_SCRIPT\` is written.
 */
export function cliLauncherFiles(runtime: string, script: string, platform: string): { name: string; content: string }[] {
  const posixPath = (p: string) => (platform === 'win32' ? p.replace(/\\/g, '/') : p)
  const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const files = [
    {
      name: 'oyakata',
      content: `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${sq(posixPath(runtime))} ${sq(posixPath(script))} "$@"\n`,
    },
  ]
  if (platform === 'win32') {
    // cmd has no escape for a double quote inside quotes; Windows paths cannot contain one.
    files.push({
      name: 'oyakata.cmd',
      content: `@setlocal\r\n@set ELECTRON_RUN_AS_NODE=1\r\n@"${runtime}" "${script}" %*\r\n`,
    })
  }
  return files
}

/**
 * The session's environment with the command added: its two variables, and
 * \`binDir\` first on PATH (Windows spells the key \`Path\`; the existing key is kept).
 */
export function withCliEnv(
  env: Record<string, string>,
  input: { sessionId: string; url: string; binDir: string; delimiter: string },
): Record<string, string> {
  const out: Record<string, string> = { ...env, [CLI_SESSION_VAR]: input.sessionId, [CLI_URL_VAR]: input.url }
  const key = Object.keys(out).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const rest = (out[key] ?? '').split(input.delimiter).filter((p) => p && p !== input.binDir)
  out[key] = [input.binDir, ...rest].join(input.delimiter)
  return out
}
