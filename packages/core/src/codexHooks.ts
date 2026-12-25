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

import { quoteShellArg } from './claudeHooks.ts'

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

/** A hook Codex leaves out until the person has reviewed it, as they are shown it. */
export interface CodexHookToReview {
  /** Its place and what it is now: changed, it is another. */
  id: string
  key: string
  hash: string
  /** The event it runs at and what it is for there, as its file has them: `PreToolUse`, `Bash`. */
  event: string
  matcher?: string
  /** What it runs. */
  runs: string
  file?: string
  /** Trusted before, and changed since. */
  changed?: true
}

/**
 * What `hooks/list` of Codex's app-server says: the hooks that wait for a review, and the IDs of
 * those reviewed. Not those the app starts Codex with, those turned off, or those an organization
 * manages.
 */
export function codexHooksReview(result: unknown): { waiting: CodexHookToReview[]; trusted: string[] } {
  const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const text = (v: unknown): string => (typeof v === 'string' ? v : '')
  const waiting = new Map<string, CodexHookToReview>()
  const trusted = new Set<string>()
  for (const hook of list(record(result).data).flatMap((folder) => list(record(folder).hooks)).map(record)) {
    const key = text(hook.key)
    const hash = text(hook.currentHash)
    if (!key || !hash || hook.enabled === false || hook.isManaged === true || hook.source === 'sessionFlags') continue
    const id = `${key} ${hash}`
    if (hook.trustStatus === 'trusted') trusted.add(id)
    if (hook.trustStatus !== 'untrusted' && hook.trustStatus !== 'modified') continue
    const event = text(hook.eventName)
    waiting.set(id, {
      id, key, hash,
      event: event.charAt(0).toUpperCase() + event.slice(1),
      ...(text(hook.matcher) ? { matcher: text(hook.matcher) } : {}),
      runs: text(hook.command) || [text(hook.server), text(hook.tool)].filter(Boolean).join(' / ') || text(hook.handlerType),
      ...(text(hook.sourcePath) ? { file: text(hook.sourcePath) } : {}),
      ...(hook.trustStatus === 'modified' ? { changed: true as const } : {}),
    })
  }
  return { waiting: [...waiting.values()].slice(0, 100), trusted: [...trusted].slice(0, 100) }
}

/** What Codex's own review asks its app-server to keep, for `config/batchWrite`: these hooks, as they were shown. */
export function codexTrustHooksParams(hooks: readonly CodexHookToReview[]): Record<string, unknown> {
  const value = Object.fromEntries(hooks.map(({ key, hash }) => [key, { trusted_hash: hash }]))
  return { edits: [{ keyPath: 'hooks.state', value, mergeStrategy: 'upsert' }], reloadUserConfig: true }
}

export interface RelayScript {
  fileName: string
  content: string
  /**
   * On Linux and macOS, the file beside the script that curl reads the address from (`-K`), to be
   * written readable by its user only.
   */
  config?: { fileName: string; content: string }
}

/** The curl config that gives the address, for a relay script of Linux or macOS (see RelayScript). */
export function curlUrlConfig(endpoint: string): string {
  return `url = "${endpoint}"\n`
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
    content: `#!/bin/sh\nexec curl -s -m 3 -o /dev/null -X POST -H 'Content-Type: application/json' --data-binary @- -K "$(dirname "$0")/codex-hook.curl"\n`,
    config: { fileName: 'codex-hook.curl', content: curlUrlConfig(endpoint) },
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
    content: `#!/bin/sh\nexec curl -s -m ${wait} -X POST -H 'Content-Type: application/json' --data-binary @- -K "$(dirname "$0")/codex-hook.curl"\n`,
    config: { fileName: 'codex-hook.curl', content: curlUrlConfig(endpoint) },
  }
}

/**
 * The Node script of the relays of a Codex session on another machine: it posts what Codex hands it
 * to the session host there, with the session's token in a header, taken from the variable named,
 * so no file there holds it. Given `answer`, it hands Codex what the host answered.
 */
function farRelayScript(tokenVar: string): string {
  return [
    '// What Codex hands a hook, posted to the session host here with this session\'s token.',
    'const [url, seconds, answer] = process.argv.slice(2)',
    "let body = ''",
    "process.stdin.setEncoding('utf8')",
    "process.stdin.on('data', (d) => { body += d })",
    "process.stdin.on('end', () => {",
    `  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (process.env.${tokenVar} || '') }, body, signal: AbortSignal.timeout(Number(seconds) * 1000) })`,
    '    .then((r) => r.text())',
    '    .then((text) => { if (answer) process.stdout.write(text) }, () => {})',
    '})',
    '',
  ].join('\n')
}

/** The files of the relays of a Codex session on another machine (see codexFarRelays), by name. */
export interface FarRelays {
  files: Record<string, { text: string; run?: boolean }>
  /** The names, in the folder they are put in, of the status relay and the one that waits for an answer. */
  status: string
  permission: string
  /** The variables they need besides the token's (see HOOK_NODE_VAR). */
  env: Record<string, string>
}

/**
 * Where a relay on Windows finds Node: a .cmd is read in the console's code page, so a path with
 * letters outside it (a user's name, say) is given in a variable rather than in the file.
 */
export const HOOK_NODE_VAR = 'OYAKATA_HOOK_NODE'

/**
 * The relays of a Codex session on another machine, for codexHookArgs: run by the Node there
 * (`node`, its path there), posting to the session host's endpoint that takes the token in a
 * header (`endpoint`, which holds none). Each finds the script beside it, so they are made before
 * the folder they go to is known. Null when a path holds a character they would have to escape.
 */
export function codexFarRelays(endpoint: string, platform: string, node: string, tokenVar: string): FarRelays | null {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/[\w/?=&.-]*$/.test(endpoint) || !/^[A-Z_][A-Z0-9_]*$/.test(tokenVar)) return null
  if (!node || (platform === 'win32' ? /["\r\n]/ : /["'%\r\n`$!^]/).test(node)) return null
  const wait = CODEX_PERMISSION_TIMEOUT_SEC - 10
  const script = { text: farRelayScript(tokenVar) }
  if (platform === 'win32') {
    const line = (args: string) => `@"%${HOOK_NODE_VAR}%" "%~dp0codex-relay.js" "${endpoint}" ${args}\r\n`
    return {
      files: { 'codex-relay.js': script, 'codex-hook.cmd': { text: line(String(TIMEOUT_SEC)) }, 'codex-permission.cmd': { text: line(`${wait} answer`) } },
      status: 'codex-hook.cmd',
      permission: 'codex-permission.cmd',
      env: { [HOOK_NODE_VAR]: node },
    }
  }
  const line = (args: string) => `#!/bin/sh\nexec '${node}' "$(dirname "$0")/codex-relay.js" '${endpoint}' ${args}\n`
  return {
    files: { 'codex-relay.js': script, 'codex-hook.sh': { text: line(String(TIMEOUT_SEC)), run: true }, 'codex-permission.sh': { text: line(`${wait} answer`), run: true } },
    status: 'codex-hook.sh',
    permission: 'codex-permission.sh',
    env: {},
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

/**
 * A Codex command that carries none of the hooks' overrides, with one that changes nothing, so that
 * the terminal runs its commands in a process of its own as it does with them. Codex shares a process
 * between terminals only where none is given (its switches, `features.*`, apart), and a command run
 * there has the variables of the terminal that started it. Codex from before that takes it too.
 */
export function withCodexProcessOfItsOwn(command: string, platform: string): string {
  return `${command} -c ${quoteShellArg('projects={}', platform)}`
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
