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

/**
 * How long Codex waits for the PermissionRequest hook. Codex waits for the
 * hook before it shows its own prompt, and takes the hook's decision (checked
 * against Codex 0.172), so the chat can answer through it, as for Claude Code.
 * Longer than the app holds a question (main/approvals.ts, 9 minutes).
 */
export const CODEX_PERMISSION_TIMEOUT_SEC = 600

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
 * The relay for the PermissionRequest hook: it waits for the app's answer and
 * hands it to Codex on standard output. An empty answer is no decision, and
 * Codex then shows its own prompt. Null under the same conditions as `codexHookRelay`.
 */
export function codexPermissionRelay(endpoint: string, platform: string): RelayScript | null {
  if (!codexHookRelay(endpoint, platform)) return null
  const wait = CODEX_PERMISSION_TIMEOUT_SEC - 10
  if (platform === 'win32') {
    return {
      fileName: 'codex-permission.cmd',
      content: `@curl.exe -s -m ${wait} -X POST -H "Content-Type: application/json" --data-binary @- "${endpoint}"\r\n`,
    }
  }
  return {
    fileName: 'codex-permission.sh',
    content: `#!/bin/sh\nexec curl -s -m ${wait} -X POST -H 'Content-Type: application/json' --data-binary @- '${endpoint}'\n`,
  }
}

/**
 * What Codex hashes to decide whether a hook is trusted: the event label and
 * the hook group, with the handler in its normalized form, as JSON with
 * sorted keys. Codex prefixes the SHA-256 hex digest with `sha256:`.
 */
export function codexHookIdentity(eventLabel: string, command: string, timeout = TIMEOUT_SEC): string {
  return JSON.stringify({
    event_name: eventLabel,
    hooks: [{ async: false, command, timeout, type: 'command' }],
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
 * A space in a relay path is escaped (a backtick in PowerShell, a backslash in
 * sh), which keeps the path out of quotes. Returns null when the path holds a
 * quote or anything else that would need more than that, and the session then
 * falls back to activity-based status.
 */
export function codexHookArgs(
  relayPath: string,
  platform: string,
  sha256Hex: (text: string) => string,
  /** The relay that waits for the chat's answer (`codexPermissionRelay`); without it, PermissionRequest only reports. */
  permissionRelayPath?: string,
  statusHooks = true,
): string[] | null {
  // The path ends up inside a TOML literal string and a shell command.
  const plain = /^[\w:\\/.~ -]+$/
  if (!plain.test(relayPath) || (permissionRelayPath !== undefined && !plain.test(permissionRelayPath))) return null
  const escapeSpaces = (path: string) => path.replace(/ /g, platform === 'win32' ? '` ' : '\\ ')
  const statusCommand = escapeSpaces(relayPath)
  const permissionCommand = permissionRelayPath === undefined ? undefined : escapeSpaces(permissionRelayPath)
  const args: string[] = []
  const trust: string[] = []
  for (const [event, label] of Object.entries(CODEX_STATUS_HOOKS)) {
    if (!statusHooks && event !== 'PermissionRequest') continue
    const waits = event === 'PermissionRequest' && permissionCommand !== undefined
    const command = waits ? permissionCommand : statusCommand
    const timeout = waits ? CODEX_PERMISSION_TIMEOUT_SEC : TIMEOUT_SEC
    args.push('-c', `hooks.${event}=[{hooks=[{type='command',command='${command}',timeout=${timeout}}]}]`)
    const hash = `sha256:${sha256Hex(codexHookIdentity(label, command, timeout))}`
    trust.push(`'${sessionFlagsSource(platform)}:${label}:0:0'={trusted_hash='${hash}'}`)
  }
  args.push('-c', `hooks.state={${trust.join(',')}}`)
  return args
}
