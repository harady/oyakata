// The `oyakata` command in a session on another machine (SSH, WSL).
//
// Another machine is trusted less than this computer: what a session there may ask for is a short
// list, and what it sees is the sessions on its own machine only. The others are not named to it,
// nor said to be there: one of them is answered as a name no session has.

import { CLI_HELP, parseCliArgs, type CliReply, type CliRequest } from './cli.ts'
import { NAME_MAX, NOTE_MAX } from './names.ts'
import { sessionsInLayout } from './layout.ts'
import { machineKey } from './place.ts'
import { SESSION_SEND_MESSAGE_MAX } from './sessionSend.ts'
import type { AppState } from './index.ts'

/** The answer to any other command from a session on another machine. */
export const FAR_CLI_REFUSED = 'oyakata: a session on another machine can rename itself, say what it is doing, see the status, and list and send to the sessions on its own machine; not this'

/**
 * The answer to reading a conversation from there (`session read`, `session send --wait`): what
 * the app reads is kept on this computer, and is not read for another machine.
 */
export const FAR_CLI_NO_READING = 'oyakata: a session on another machine cannot read conversations yet; send without --wait'

/** The answer to a name, for a session there, that another session has: which, or where, is not said. */
export const FAR_CLI_NAME_TAKEN = 'oyakata: another session has that name; pick another'

export const FAR_CLI_HELP = [
  'Usage: oyakata <command>',
  '',
  'In a session on another machine, the command reaches only the sessions on that machine:',
  '  session rename <name>     Rename this session',
  `  session note <text>       Say what this session is doing now (up to ${NOTE_MAX} characters; --clear takes it away)`,
  '  status [--json]           How many sessions on this machine, and what they are doing',
  '  session list [--json]     List the sessions on this machine',
  '  session send --to <name or ID> [--compact] <message>',
  '                            Send a message to a session on this machine (--message <text> also)',
  '  help                      Show this help',
  '',
  `Names are one line, up to ${NAME_MAX} characters.`,
].join('\n')

/** What `oyakata session …` may do there. */
const FAR_SESSION_ACTIONS = ['rename', 'note', 'list', 'read', 'send', '--help', '-h', 'help']

/** Characters that turn the way text runs, or have no width: kept out of a name or a note, where they would show on this computer's screen. */
// eslint-disable-next-line no-misleading-character-class
const UNSEEN = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g

/** The longest any one word is taken: the longest message a session may send. */
const WORD_MAX = SESSION_SEND_MESSAGE_MAX

/** A word as it is taken from there: cut to length, with no control characters but new lines and tabs. */
export function farCliWord(word: string): string {
  // eslint-disable-next-line no-control-regex
  return word.slice(0, WORD_MAX).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

/**
 * What a session on another machine asked for, if it may: its words made safe (see farCliWord), or
 * the answer to give at once. Its help is the short one; any other command is refused.
 */
export function farCliArgs(args: readonly unknown[]): { args: string[]; request: CliRequest } | CliReply {
  if (args.some((a) => typeof a !== 'string')) return { ok: false, message: 'oyakata: arguments must be text' }
  const plain = (args as string[]).map(farCliWord)
  // By its first words, before it is read: what another command would answer is not given either.
  const [target, action] = plain
  // A name and a note are shown here as they are: nothing in them that is not seen.
  const words = target === 'session' && (action === 'rename' || action === 'note') ? plain.map((w) => w.replace(UNSEEN, '')) : plain
  const known = target === undefined || target === 'help' || target === '--help' || target === '-h' || target === 'status' || (target === 'session' && FAR_SESSION_ACTIONS.includes(action ?? ''))
  if (!known) return { ok: false, message: FAR_CLI_REFUSED }
  const read = parseCliArgs(words)
  if ('ok' in read) return { ...read, message: read.message.split(CLI_HELP).join(FAR_CLI_HELP) }
  if (read.kind === 'session-read' || (read.kind === 'session-send' && read.waitSeconds !== undefined)) return { ok: false, message: FAR_CLI_NO_READING }
  return allowedFar(read) ? { args: words, request: read } : { ok: false, message: FAR_CLI_REFUSED }
}

function allowedFar(request: CliRequest): boolean {
  switch (request.kind) {
    case 'session-rename':
      // Itself only: another session's name is changed by `session-rename-other`, never allowed.
      return request.session === undefined
    case 'session-note':
      return true
    case 'session-list':
      return request.what === undefined || request.what === 'status'
    case 'session-send':
      // From a file there: the app would read a file of this computer by the name.
      return request.message !== undefined && request.file === undefined
    default:
      return false
  }
}

/**
 * The app as a session on `machine` (see machineKey) sees it: only the sessions there, and the
 * workbenches that show one of them.
 */
export function stateOnMachine(state: AppState, machine: string): AppState {
  const sessions = state.sessions.filter((s) => machineKey(s.cwd) === machine)
  const ids = new Set(sessions.map((s) => s.id))
  return { ...state, sessions, workbenches: state.workbenches.filter((w) => sessionsInLayout(w.layout).some((id) => ids.has(id))) }
}

/**
 * The folder of the `oyakata` command in a session on another machine (see farCliFiles in the
 * desktop app): put on PATH there once the shell has read its profile, and named to PowerShell.
 */
export const CLI_BIN_VAR = 'OYAKATA_CLI_BIN'
