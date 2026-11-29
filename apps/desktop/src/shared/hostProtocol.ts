// What the app and its session host say to each other.
//
// The session host is a process of its own that runs what the sessions run, their terminals
// for now (see src/host/index.ts); the app's main process talks to it over a local pipe that only this
// user can open, one JSON message per line. The first message is `hello`, with the host's
// token: a client that does not know it is cut off. Both sides say which version of these
// messages they speak; a message of a kind not known is left alone, so a newer side can add
// kinds without breaking an older one.

/** The version of these messages. Raised only for a change an older side would misread. */
export const HOST_PROTOCOL = 1

/** What the host is started with, in its environment (never on its command line). */
export const HOST_TOKEN_VAR = 'OYAKATA_HOST_TOKEN'
export const HOST_PIPE_VAR = 'OYAKATA_HOST_PIPE'
/** The file the host writes once it listens, next to the app's other data: where it is. */
export const HOST_INFO_FILE = 'session-host.json'

/**
 * What kind of process a session runs: a terminal (a shell, an agent drawing its own screen), or
 * one spoken to in JSON over its standard input and output (`pipe`; not run yet, so a host asked
 * for one says it cannot). A kind a host does not know is refused the same way.
 */
export type HostProcessKind = 'terminal' | 'pipe'

export interface HostSpawn {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
}

/** From the app to the host. `rid` pairs a request with its reply. */
export type ToHost =
  | { t: 'hello'; token: string; protocol: number }
  | { t: 'spawn'; rid: number; id: string; kind: HostProcessKind; spawn: HostSpawn }
  | { t: 'write'; id: string; data: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'kill'; id: string }
  /** The app is quitting: every terminal ends, with all it started, and so does the host. */
  | { t: 'stop' }

/** From the host to the app. */
export type FromHost =
  | { t: 'hello'; protocol: number; pid: number }
  | { t: 'spawned'; rid: number; ok: true; pid: number }
  | { t: 'spawned'; rid: number; ok: false; error: string }
  /** Each terminal's own, by its process: one started again under the same ID is another. */
  | { t: 'data'; id: string; pid: number; data: string }
  | { t: 'exit'; id: string; pid: number; exitCode: number }

/** What the host writes to HOST_INFO_FILE. */
export interface HostInfo {
  pid: number
  pipe: string
  protocol: number
}

/**
 * Splits what arrives on the pipe into messages, one per line: `rest` is the start of a line
 * still coming, to be given back with the next piece. A line that is not JSON is dropped.
 */
export function readMessages(rest: string, piece: string): { messages: unknown[]; rest: string } {
  const text = rest + piece
  const lines = text.split('\n')
  const left = lines.pop() ?? ''
  const messages: unknown[] = []
  for (const line of lines) {
    if (!line) continue
    try {
      messages.push(JSON.parse(line))
    } catch {
      // Not one of ours: dropped.
    }
  }
  return { messages, rest: left }
}

/** One message, as it is sent. */
export function messageLine(message: ToHost | FromHost): string {
  return `${JSON.stringify(message)}\n`
}

/** The most the start of a line may hold before the line is given up as not one of ours. */
export const MAX_LINE = 16 * 1024 * 1024
