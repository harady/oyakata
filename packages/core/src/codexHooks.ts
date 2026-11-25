// Codex status hooks.
//
// Codex runs command hooks (no HTTP hooks), in the same shell it uses for its
// own commands (PowerShell on Windows). To stay clear of shell quoting, each
// session gets a tiny relay script with no arguments: it posts the hook's JSON
// from stdin to the app's local endpoint with curl. The hooks themselves are
// passed on the command line as `-c` overrides, so no Codex config file is
// written.
//
// Codex only runs hooks that the user has trusted, and records trust as a
// hash of the hook's definition. Trust read from a `-c` override counts for
// that launch only, so the app passes the hash of its own hooks next to them.
// The user's own hooks, and hooks from projects, are still checked as usual.

/** Hook events the app listens to, with the labels Codex uses in trust keys. */
export const CODEX_STATUS_HOOKS = {
  UserPromptSubmit: 'user_prompt_submit',
  PreToolUse: 'pre_tool_use',
  PermissionRequest: 'permission_request',
  PostToolUse: 'post_tool_use',
  Stop: 'stop',
  Interrupt: 'interrupt',
} as const

/** Codex caps `Interrupt` hooks at 3 seconds. */
const TIMEOUT_SEC = 3

export interface RelayScript {
  fileName: string
  content: string
}

/**
 * The relay script for one session. Returns null when the endpoint holds a
 * character that the script would have to escape.
 */
export function codexHookRelay(endpoint: string, platform: string): RelayScript | null {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/[\w/?=&.-]*$/.test(endpoint)) return null
  if (platform === 'win32') {
    return {
      fileName: 'codex-hook.cmd',
      content: `@curl.exe -s -m 3 -o NUL -X POST -H "Content-Type: application/json" --data-binary @- "${endpoint}"\r\n`,
    }
  }
  return {
    fileName: 'codex-hook.sh',
    content: `#!/bin/sh\nexec curl -s -m 3 -o /dev/null -X POST -H 'Content-Type: application/json' --data-binary @- '${endpoint}'\n`,
  }
}

/**
 * What Codex hashes to decide whether a hook is trusted: the event label and
 * the hook group, with the handler in its normalized form, as JSON with
 * sorted keys. Codex prefixes the SHA-256 hex digest with `sha256:`.
 */
export function codexHookIdentity(eventLabel: string, command: string): string {
  return JSON.stringify({
    event_name: eventLabel,
    hooks: [{ async: false, command, timeout: TIMEOUT_SEC, type: 'command' }],
  })
}

/** The source name Codex gives hooks that come from `-c` overrides. */
function sessionFlagsSource(platform: string): string {
  return platform === 'win32' ? 'C:\\<session-flags>\\config.toml' : '/<session-flags>/config.toml'
}

/**
 * The `-c` overrides that add the status hooks and trust them, as separate
 * arguments (not yet quoted for a shell). `sha256Hex` hashes a string.
 *
 * Returns null when the relay path cannot be written without quotes, for
 * example when it contains a space. The session then falls back to
 * activity-based status.
 */
export function codexHookArgs(
  relayPath: string,
  platform: string,
  sha256Hex: (text: string) => string,
): string[] | null {
  // The path ends up inside a TOML literal string and a shell command.
  if (!/^[\w:\\/.~-]+$/.test(relayPath)) return null
  const args: string[] = []
  const trust: string[] = []
  for (const [event, label] of Object.entries(CODEX_STATUS_HOOKS)) {
    args.push('-c', `hooks.${event}=[{hooks=[{type='command',command='${relayPath}',timeout=${TIMEOUT_SEC}}]}]`)
    const hash = `sha256:${sha256Hex(codexHookIdentity(label, relayPath))}`
    trust.push(`'${sessionFlagsSource(platform)}:${label}:0:0'={trusted_hash='${hash}'}`)
  }
  args.push('-c', `hooks.state={${trust.join(',')}}`)
  return args
}
