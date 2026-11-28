// The `oyakata` command that agents (and people) run inside a session.
//
// Every session gets `OYAKATA_SESSION_ID` and `OYAKATA_CLI_URL` in its
// environment, and a folder on its PATH with a small launcher (see
// `cliLauncherFiles`). The launcher runs `CLI_SCRIPT` with the app's own
// runtime, which posts the arguments to the app; the app parses them here and
// answers with the text to print.

import { renameSession, renameWorkbench, type AppState, type Workbench } from './index.ts'
import { cleanName, NAME_MAX } from './names.ts'
import { sessionsInLayout } from './layout.ts'

export const CLI_SESSION_VAR = 'OYAKATA_SESSION_ID'
export const CLI_URL_VAR = 'OYAKATA_CLI_URL'
/** The app's executable, which the launchers run as Node. Passed this way so no path is written into them. */
export const CLI_RUNTIME_VAR = 'OYAKATA_CLI_RUNTIME'

export type CliRequest = { kind: 'session-rename'; name: string } | { kind: 'workbench-rename'; name: string }

/** What the command prints, and whether it succeeded. */
export interface CliReply {
  ok: boolean
  message: string
}

export const CLI_HELP = [
  'Usage: oyakata <command>',
  '',
  'Commands:',
  '  session rename <name>     Rename the session this command runs in',
  '  workbench rename <name>   Rename the workbench that shows this session',
  '                            (the one on screen, if it shows the session)',
  '  help                      Show this help',
  '',
  `The name can also be given as --name <name>. Names are one line, up to ${NAME_MAX} characters.`,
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
  const raw = nameFrom(rest)
  if (raw === null) {
    return { ok: false, message: `oyakata: give the name once, either as words or after --name, as in: oyakata ${target} rename "New name"` }
  }
  const name = cleanName(raw)
  if (!name) return { ok: false, message: `oyakata: give the new name, as in: oyakata ${target} rename "New name"` }
  return { kind: target === 'session' ? 'session-rename' : 'workbench-rename', name }
}

/**
 * The name from `<name words…>` or `--name <name>` / `--name=<name>`. Null
 * when both forms are mixed, or --name is given twice, so no part is dropped silently.
 */
function nameFrom(rest: string[]): string | null {
  const flags = rest.filter((w) => w === '--name' || w.startsWith('--name='))
  if (flags.length === 0) return rest.join(' ')
  if (flags.length > 1) return null
  if (rest[0] === '--name') return rest.length === 2 ? rest[1]! : null
  return rest.length === 1 ? rest[0]!.slice('--name='.length) : null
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
    // Stamped now: later than any earlier `/rename`, so this name stays until the next one.
    return { state: renameSession(state, sessionId, request.name, now), reply: { ok: true, message: `Renamed the session to "${request.name}"` } }
  }
  const wb = workbenchForSession(state, sessionId)
  if (!wb) return { state, reply: { ok: false, message: 'oyakata: no workbench shows this session' } }
  return { state: renameWorkbench(state, wb.id, request.name), reply: { ok: true, message: `Renamed the workbench "${wb.name}" to "${request.name}"` } }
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

/** The file name of `CLI_SCRIPT`, next to the launchers. */
export const CLI_SCRIPT_NAME = 'oyakata-cli.js'

/**
 * The launcher files for the folder put on each session's PATH: `oyakata`
 * for POSIX shells (also Git Bash on Windows) and `oyakata.cmd` for Windows
 * shells. They run `CLI_SCRIPT_NAME` from their own folder with the app's
 * executable (`OYAKATA_CLI_RUNTIME`) as Node, through ELECTRON_RUN_AS_NODE.
 *
 * No path is written into them: cmd reads a .cmd file in the console's code
 * page, so a path with, say, Japanese characters written as UTF-8 would not be found.
 */
export function cliLauncherFiles(platform: string): { name: string; content: string }[] {
  const outside = 'oyakata: run this inside a session started by Oyakata'
  const files = [
    {
      name: 'oyakata',
      content: [
        '#!/bin/sh',
        `[ -n "$${CLI_RUNTIME_VAR}" ] || { echo '${outside}' >&2; exit 1; }`,
        `script="$(dirname "$0")/${CLI_SCRIPT_NAME}"`,
        // Git Bash: hand the Windows program a Windows path, and turn off path
        // conversion so a name such as "/docs" reaches it as typed.
        'if command -v cygpath >/dev/null 2>&1; then script=$(cygpath -w "$script"); fi',
        `ELECTRON_RUN_AS_NODE=1 MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' exec "$${CLI_RUNTIME_VAR}" "$script" "$@"`,
        '',
      ].join('\n'),
    },
  ]
  if (platform === 'win32') {
    files.push({
      name: 'oyakata.cmd',
      content: [
        '@echo off',
        'setlocal',
        `if not defined ${CLI_RUNTIME_VAR} (echo ${outside} 1>&2& exit /b 1)`,
        'set ELECTRON_RUN_AS_NODE=1',
        `"%${CLI_RUNTIME_VAR}%" "%~dp0${CLI_SCRIPT_NAME}" %*`,
        '',
      ].join('\r\n'),
    })
  }
  return files
}

/**
 * The session's environment with the command added: its variables, and
 * `binDir` first on PATH (Windows spells the key `Path`; the existing key is kept).
 */
export function withCliEnv(
  env: Record<string, string>,
  input: { sessionId: string; url: string; runtime: string; binDir: string; delimiter: string },
): Record<string, string> {
  const out: Record<string, string> = {
    ...env,
    [CLI_SESSION_VAR]: input.sessionId,
    [CLI_URL_VAR]: input.url,
    [CLI_RUNTIME_VAR]: input.runtime,
  }
  const key = Object.keys(out).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const rest = (out[key] ?? '').split(input.delimiter).filter((p) => p && p !== input.binDir)
  out[key] = [input.binDir, ...rest].join(input.delimiter)
  return out
}
