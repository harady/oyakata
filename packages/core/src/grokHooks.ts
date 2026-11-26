// Grok Build status hooks.
//
// Grok reads hooks only from files (`$GROK_HOME/hooks/*.json`, its config
// files, or the project); its `GROK_CONFIG` overlay drops hooks. So, with the
// user's consent, the app installs one hook file there once. It runs a small
// relay script that does nothing unless Oyakata is running:
//
// - While the app runs, it writes its endpoint to `oyakata-endpoint-<tag>.txt`
//   beside the relay, and deletes the file when it quits. The tag differs per
//   data folder, so an installed Oyakata and a development build can run at
//   the same time without taking the relay away from each other.
// - The relay posts the hook's JSON to every endpoint file it finds, or exits
//   quietly when there is none or no app answers. Each app drops events for
//   Grok sessions it did not start.
//
// Grok may run hooks in a shared background process for all its sessions, so
// the endpoint names no Oyakata session. The app matches events to sessions
// by Grok's session ID, which it assigns itself with `--session-id`.

export const GROK_HOOK_FILE = 'oyakata-status.json'
/** Endpoint files start with this; the relay reads every `oyakata-endpoint*.txt`. */
export const GROK_ENDPOINT_PREFIX = 'oyakata-endpoint'

/** The endpoint file of one Oyakata, named by a tag of its data folder. */
export function grokEndpointFileName(tag: string): string {
  return `${GROK_ENDPOINT_PREFIX}-${tag.replace(/[^\w-]/g, '_')}.txt`
}

export function grokRelayFileName(platform: string): string {
  return platform === 'win32' ? 'oyakata-status-relay.cmd' : 'oyakata-status-relay.sh'
}

/**
 * The relay script. Its optional first argument is a notification type. curl
 * reads the event from stdin once and posts it to every URL it is given.
 */
export function grokRelayScript(platform: string): string {
  if (platform === 'win32') {
    return [
      '@echo off',
      'rem Installed by Oyakata. Posts Grok hook events to every running Oyakata; does nothing otherwise.',
      'setlocal EnableDelayedExpansion',
      'set "OYAKATA_URLS="',
      `for %%F in ("%~dp0${GROK_ENDPOINT_PREFIX}*.txt") do (`,
      '  set "OYAKATA_URL="',
      '  set /p OYAKATA_URL=<"%%~F"',
      '  if defined OYAKATA_URL (',
      '    if not "%~1"=="" set "OYAKATA_URL=!OYAKATA_URL!&notification=%~1"',
      '    set OYAKATA_URLS=!OYAKATA_URLS! "!OYAKATA_URL!"',
      '  )',
      ')',
      'if not defined OYAKATA_URLS exit /b 0',
      'curl.exe -s -m 3 -X POST -H "Content-Type: application/json" --data-binary @- !OYAKATA_URLS! >NUL 2>&1',
      'exit /b 0',
      '',
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    '# Installed by Oyakata. Posts Grok hook events to every running Oyakata; does nothing otherwise.',
    'n="$1"',
    'dir=$(dirname "$0")',
    'set --',
    `for f in "$dir"/${GROK_ENDPOINT_PREFIX}*.txt; do`,
    '  [ -f "$f" ] || continue',
    '  url=$(head -n 1 "$f")',
    '  [ -n "$url" ] || continue',
    '  [ -n "$n" ] && url="$url&notification=$n"',
    '  set -- "$@" "$url"',
    'done',
    '[ $# -gt 0 ] || exit 0',
    `curl -s -m 3 -X POST -H 'Content-Type: application/json' --data-binary @- "$@" >/dev/null 2>&1`,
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
