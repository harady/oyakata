import type { CliReply, SessionStatus, TurnEnd } from '@oyakata/core'
import type { AgentEvent, StatusSource, TerminalSize } from './api'
import { TerminalInputModes } from './terminalModes.ts'

/** What arrives on the pipe, read into messages (see pipeMessages.ts). */
export { MessageReader } from './pipeMessages.ts'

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
 * one spoken to in JSON lines over its standard input and output (`pipe`: an agent's stream mode,
 * which has no screen; a host from before it says it cannot start one). A kind a host does not know
 * is refused that way.
 */
export type HostProcessKind = 'terminal' | 'pipe'

/**
 * A terminal asked where its cursor is (DSR 6), the shape of its answer (CPR), and the answer the
 * host gives for one nobody draws: the shell started after an agent (HostSpawn.then) asks, so its
 * pseudo-console goes on from there rather than from a cleared screen, and waits for the answer.
 */
export const CURSOR_QUESTION = '\x1b[6n'
export const CURSOR_ANSWER = /\x1b\[\d+;\d+R/
export const CURSOR_AT_TOP = '\x1b[1;1R'
export const CURSOR_ANSWER_MS = 1500

export interface HostSpawn {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  /** An agent run in a shell: the host notes when the shell says it has ended (AGENT_ENDED_MARK). */
  agent?: boolean
  /**
   * A shell to start in the same terminal once its first process ends by itself (not when it is
   * ended on purpose), after the mark that its agent ended: so an agent started without a shell
   * leaves one open, as one started in a shell does, with no shell waiting behind it meanwhile.
   * Only for a host that says it can (`shellAfter` in hello).
   */
  then?: { file: string; args: string[] }
  /**
   * A pipe's protocol, which its status is read from: Claude Code's stream mode (the default) or
   * Codex's app-server. Over ACP the app tells the status itself (see acpSessions.ts).
   */
  protocol?: 'claude-stream' | 'codex-app-server' | 'acp'
  /** What its status is read from (see statusTracker.ts): its agent's hooks, its activity, or nothing. */
  statusSource?: StatusSource
}

/** A terminal the host runs, as it tells a client that comes (an app started again). */
export interface HostTerminal {
  id: string
  pid: number
  /** The folder of a pipe, for checking it against the app's saved session location. */
  cwd?: string
  /** Its agent has ended, its shell left open (see HostSpawn.agent). */
  agentEnded: boolean
  /** Its status as the host keeps it (see statusTracker.ts). */
  status?: SessionStatus
  source?: StatusSource
  end?: TurnEnd
  resetsAt?: number
}

/** A program the host was asked to end and that runs still, as it tells a client that comes. */
export interface HostEnding {
  id: string
  pid: number
  cwd?: string
  /** Its session's title, as the app gave it when it asked. */
  title?: string
}

/** From the app to the host. `rid` pairs a request with its reply. */
export type ToHost =
  | { t: 'hello'; token: string; protocol: number }
  | { t: 'spawn'; rid: number; id: string; kind: HostProcessKind; spawn: HostSpawn }
  | { t: 'write'; id: string; data: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  /** `title`: the session's, told again to a client that comes while it is ending (see HostEnding). */
  | { t: 'kill'; id: string; title?: string }
  /** Ends one again that was asked to end and has not. Only for a host that says what it is ending (`ending` in hello). */
  | { t: 'end-again'; id: string; pid: number }
  /** The app is quitting: every terminal ends, with all it started, and so does the host. */
  | { t: 'stop' }
  /**
   * Taking up a terminal the host ran before this client came: what it printed lately is sent
   * again (`replay`), then all it prints from then on.
   */
  | { t: 'attach'; id: string; pid: number; viewOnly?: boolean }
  /** What a terminal printed lately, for the app alone: nothing is drawn again. Only for a host that says it can (`reads` in hello). */
  | { t: 'read'; rid: number; id: string }
  /**
   * When this client goes, the host stays and its terminals run on: for `forMs`, or while any of
   * them runs (null), waiting for a client to come. Without it, the host ends with the client.
   */
  | { t: 'keep'; forMs: number | null }
  /**
   * The sessions the app has: of the terminals the host told it of when it came, those of any
   * other session end, with all they started.
   */
  | { t: 'keep-only'; ids: string[] }
  /**
   * How sessions share the computer (see sessionPriority.ts): below normal priority, and keeping
   * to three quarters of the processors (Windows). Told as the client comes and when changed; the
   * host changes the sessions running at once. Until told, its programs start below normal and the
   * processors are left as they are: they are set once told (the app tells first, before any session).
   */
  | { t: 'cpu'; belowNormal: boolean; keepProcessorsFree: boolean }
  /** The app's answer to a permission prompt held for it (see `hook-permission`); null: none. */
  | { t: 'hook-answer'; rid: number; reply: string | null }
  /** The app's answer to a session's `oyakata` command (see `cli`). */
  | { t: 'cli-answer'; rid: number; reply: CliReply }
  /**
   * For a terminal's status: what an agent reported that names no session (Grok Build's shared
   * hook), once the app has told whose it is; and a permission prompt answered from the app.
   */
  | { t: 'status-hook'; id: string; event: AgentEvent }
  | { t: 'approval-answered'; id: string }

/** From the host to the app. */
export type FromHost =
  /** What the host uses, said as the app connects and now and then with a status: the last is told in the log if it goes without a word (see hostEnd.ts). */
  | { t: 'load'; usedMB: number; heapMB: number }
  /**
   * `fingerprint`: the mark of the code it runs (see hostFingerprint.ts). `renewal`: the number that
   * says whether a later version of the app goes on with it (see hostRenewal.ts; 0.1.11 and before
   * say none). `execPath`: the program it runs on, which says whether it runs apart from the app's
   * files (see hostFiles.ts).
   * `keepsStatus`: it keeps each terminal's status and says it (`status`); a host of an earlier
   * version does not, and the app keeps the statuses of its terminals itself.
   * `ending`: what it was asked to end and has not ended; a host of an earlier version says none,
   * and cannot be asked again.
   */
  | { t: 'hello'; protocol: number; pid: number; terminals?: HostTerminal[]; hooks?: HostHooks; fingerprint?: string; renewal?: number; execPath?: string; keepsStatus?: boolean; shellAfter?: boolean; reads?: boolean; ending?: HostEnding[] }
  | { t: 'spawned'; rid: number; ok: true; pid: number }
  | { t: 'spawned'; rid: number; ok: false; error: string }
  /** Each terminal's own, by its process: one started again under the same ID is another. */
  | { t: 'data'; id: string; pid: number; data: string }
  /** `error`: for a pipe that failed, the end of what it wrote to its error output. */
  | { t: 'exit'; id: string; pid: number; exitCode: number; error?: string; tail?: string }
  /** What a terminal printed lately, for a client that takes it up (see `attach`). */
  | { t: 'replay'; id: string; pid: number; data: string; size?: TerminalSize }
  // What the agents report to the host's endpoint (see hookServer.ts), passed on as it comes. The
  // last of each session's is passed on again to a client that takes its terminal up.
  | { t: 'hook-event'; event: AgentEvent }
  /** The answer to `read`: a terminal's `data` and size; neither when it has ended or is not a terminal. */
  | { t: 'read'; rid: number; data?: string; size?: TerminalSize }
  /** A permission prompt held for the app to answer (`hook-answer`); `gone` once the agent hung up. */
  | { t: 'hook-permission'; rid: number; sessionId: string; body: unknown }
  | { t: 'hook-gone'; rid: number }
  | { t: 'status-line'; sessionId: string; payload: unknown }
  /** A session's `oyakata` command, for the app to answer (`cli-answer`). */
  | { t: 'cli'; rid: number; sessionId: string; payload: unknown }
  /**
   * A terminal's status, as the host keeps it (see statusTracker.ts), on each change and to a
   * client that takes the terminal up.
   */
  | { t: 'status'; id: string; pid: number; status: SessionStatus; source: StatusSource; turnFailed?: true; end?: TurnEnd; resetsAt?: number }

/**
 * The host's endpoint for the agents' status hooks: its port, and the keys the sessions' tokens
 * come from, so the app can give each session its addresses (see hookEndpoints).
 */
export interface HostHooks {
  port: number
  secret: string
  sharedKey: string
  /** Its endpoint takes a session's token in a header. */
  byHeader?: boolean
}

/** What the host writes to HOST_INFO_FILE, readable by this user only: how to reach it again. */
export interface HostInfo {
  pid: number
  pipe: string
  protocol: number
  token: string
}

/**
 * How much of what each terminal printed the host keeps to send again (characters): about as much
 * as a terminal in the window keeps to scroll back to (10,000 lines), so a window drawn anew (after
 * it was folded) shows about what it showed.
 */
export const HOST_REPLAY_CHARS = 1024 * 1024

/**
 * The end of a terminal's output, kept to send again: at least the last `max` characters once
 * there are that many. Pieces gather into flat blocks of a few KB (a string joined piece by piece
 * holds a link for each piece, and a terminal sends many small ones), and the oldest blocks go
 * once the rest hold `max`. What is sent again starts at a line (a line cut in the middle would
 * start in the middle of an escape sequence).
 */
export class OutputTail {
  private blocks: string[] = []
  private blocksLength = 0
  private pending: string[] = []
  private pendingLength = 0
  private cut = false
  private readonly modes = new TerminalInputModes()
  private readonly max: number

  constructor(max = HOST_REPLAY_CHARS) {
    this.max = max
  }

  add(piece: string): void {
    this.modes.see(piece)
    this.pending.push(piece)
    this.pendingLength += piece.length
    if (this.pendingLength < OUTPUT_BLOCK) return
    const block = this.pending.join('')
    this.pending = []
    this.pendingLength = 0
    this.blocks.push(block)
    this.blocksLength += block.length
    while (this.blocks.length > 1 && this.blocksLength - this.blocks[0]!.length >= this.max) {
      this.blocksLength -= this.blocks.shift()!.length
      this.cut = true
    }
  }

  text(): string {
    const all = this.blocks.join('') + this.pending.join('')
    if (!this.cut) return all
    const line = all.indexOf('\n')
    return line < 0 ? '' : all.slice(line + 1)
  }

  /**
   * What a terminal is drawn again from: the text, and once its start is gone, the input modes the
   * program set in it (bracketed paste and the like), which a terminal drawn from the rest alone
   * would not be in.
   */
  again(): string {
    return this.cut ? this.text() + this.modes.switches() : this.text()
  }
}

/** How large the blocks a terminal's output is kept in grow before they are joined (characters). */
const OUTPUT_BLOCK = 4096

/** One message, as it is sent. */
export function messageLine(message: ToHost | FromHost): string {
  return `${JSON.stringify(message)}\n`
}

/** The most the start of a line may hold before the line is given up as not one of ours. */
export const MAX_LINE = 16 * 1024 * 1024
