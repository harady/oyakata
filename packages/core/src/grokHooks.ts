// Grok Build status hooks.
//
// Grok reads hooks only from files (`$GROK_HOME/hooks/*.json`, its config
// files, or the project); its `GROK_CONFIG` overlay drops hooks. So, with the
// user's consent, the app installs one hook file there once. It runs a small
// relay script that does nothing unless Oyakata is running:
//
// - While the app runs, it writes its endpoint to `oyakata-endpoint.txt`
//   beside the relay, and deletes the file when it quits.
// - The relay posts the hook's JSON to that endpoint, or exits quietly when
//   the file is missing or the app does not answer.
//
// Grok may run hooks in a shared background process for all its sessions, so
// the endpoint names no Oyakata session. The app matches events to sessions
// by Grok's session ID, which it assigns itself with `--session-id`.

export const GROK_HOOK_FILE = 'oyakata-status.json'
export const GROK_ENDPOINT_FILE = 'oyakata-endpoint.txt'

export function grokRelayFileName(platform: string): string {
  return platform === 'win32' ? 'oyakata-status-relay.cmd' : 'oyakata-status-relay.sh'
}

/** The relay script. Its optional first argument is a notification type. */
export function grokRelayScript(platform: string): string {
  if (platform === 'win32') {
    return [
      '@echo off',
      'rem Installed by Oyakata. Posts Grok hook events to Oyakata while it runs; does nothing otherwise.',
      `set "OYAKATA_URL_FILE=%~dp0${GROK_ENDPOINT_FILE}"`,
      'if not exist "%OYAKATA_URL_FILE%" exit /b 0',
      'set "OYAKATA_URL="',
      'set /p OYAKATA_URL=<"%OYAKATA_URL_FILE%"',
      'if not defined OYAKATA_URL exit /b 0',
      'if not "%~1"=="" set "OYAKATA_URL=%OYAKATA_URL%&notification=%~1"',
      'curl.exe -s -m 3 -o NUL -X POST -H "Content-Type: application/json" --data-binary @- "%OYAKATA_URL%"',
      'exit /b 0',
      '',
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    '# Installed by Oyakata. Posts Grok hook events to Oyakata while it runs; does nothing otherwise.',
    `f="$(dirname "$0")/${GROK_ENDPOINT_FILE}"`,
    '[ -f "$f" ] || exit 0',
    'url=$(head -n 1 "$f")',
    '[ -n "$url" ] || exit 0',
    '[ -n "$1" ] && url="$url&notification=$1"',
    `curl -s -m 3 -o /dev/null -X POST -H 'Content-Type: application/json' --data-binary @- "$url" >/dev/null 2>&1`,
    'exit 0',
    '',
  ].join('\n')
}

/** Events the hook file subscribes to. `SessionEnd` is left out: the process exit says that. */
const TURN_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'Stop',
  'StopFailure',
  'StopCancelled',
] as const

/** Notification types that change the status; the relay passes the type along. */
const NOTIFICATIONS = ['permission_prompt', 'idle_prompt'] as const

/**
 * The hook file's content. `args` makes Grok start the relay directly, with
 * no shell in between, so the path may contain spaces.
 */
export function grokHookFile(relayPath: string): { hooks: Record<string, unknown[]> } {
  const handler = (args: string[]) => ({ type: 'command', command: relayPath, args, timeout: 5 })
  const hooks: Record<string, unknown[]> = {}
  for (const event of TURN_EVENTS) hooks[event] = [{ hooks: [handler([])] }]
  hooks.Notification = NOTIFICATIONS.map((type) => ({ matcher: type, hooks: [handler([type])] }))
  return { hooks }
}

/** The endpoint written for the relay: no session, events are matched by Grok's session ID. */
export function grokEndpoint(baseEndpoint: string): string {
  return `${baseEndpoint}${baseEndpoint.includes('?') ? '&' : '?'}vendor=grok`
}
