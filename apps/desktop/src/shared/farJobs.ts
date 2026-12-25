// What the app and its helper on another machine (src/host/far.ts) say to each other.

import { StringDecoder } from 'node:string_decoder'

/** What the line with the helper's answer starts with. */
export const FAR_ANSWER = 'oyakata answers: '

/** `env`: the environment programs get there, and the person's shell's (null when it did not start or end, and on Windows, where they are the same). `word`: the machine's own (null when it can keep none). */
export interface FarEnvironments {
  plain: Record<string, string>
  shell: Record<string, string> | null
  word: string | null
}

/** A file of a session's. `run`: a program, started by its name. */
export interface FarFile {
  text: string
  run?: boolean
}

/** `files`: the folder has one for each session. */
export interface FilesJob {
  /** Every session's folder but these goes. */
  only?: readonly string[]
  /** A session's folder, and what to write in it. */
  put?: { id: string; files: Record<string, FarFile> }
}

/** `check`: commands that only read, each run to its end with the person's environment. */
export interface FarCheckJob {
  env: Record<string, string>
  /** By a name of the caller's: the program and what it is given. */
  commands: Record<string, string[]>
  /** Each has this long. */
  ms: number
}

/** `program`: a command, made into the program that starts it without a shell there, and what it is given. */
export interface FarProgramJob {
  words: string[]
  env: Record<string, string>
}

/** The program and what it is given; else why it cannot be started that way. */
export type FarProgram = { file: string; args: string[] } | { error: string }

/** What one of them did. `missing`: there is no such program there. */
export interface FarChecked {
  missing?: true
  timedOut?: true
  code: number | null
  /** What it printed, its errors too: its start. */
  output: string
}

/** On Windows, in the folder of what a host keeps: what it runs from. A program's command line can be read there by an administrator only. */
export const COPIES_FILE = 'copies.json'
export interface CopiesUsed {
  pid: number
  /** The names of their folders in `~/.oyakata/host`. */
  copies: string[]
}

/** The most folders told of one folder. */
export const FAR_FOLDERS_MAX = 2000

/** `folders`: a folder there and those in it, to choose one from. */
export type FarFolders =
  | {
      /** Its whole path. */
      path: string
      /** Those in it, by name; `git`: a repository or a worktree. Hidden ones are left out. */
      folders: { name: string; git: boolean }[]
      /** How many more there are, not told. */
      more?: number
      /** Whether the folder itself is one. */
      git: boolean
      /** What is listed are the drives of a Windows machine, above all its folders: none to work in itself. */
      drives?: true
    }
  /** Why it cannot be shown: there is none of that name, or it is not the person's to open. */
  | { problem: 'missing' | 'denied' }

/** The variables that say an agent keeps its files elsewhere than usual, which its conversations are read by. */
export const FAR_CHAT_HOMES = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME'] as const

/**
 * `chat`: the first line it is given. Each line after it is a request for the chat worker, and each
 * line marked as an answer is a message of its (see src/main/chatWorker.ts).
 */
export interface FarChatJob {
  /** The folder there for the images of conversations. */
  images: string
  /** The name the app knows that machine by. */
  machine: string
  /** Those of FAR_CHAT_HOMES that are set for the person. */
  homes: Record<string, string>
}

/** `usage`: the first line it is given. Each line after it is a request for the usage worker, and each answer a message of its (see src/main/usageBreakdown.ts). */
export interface FarUsageJob {
  /** Those of FAR_CHAT_HOMES that are set for the person. */
  homes: Record<string, string>
  /** The app's: its days are counted. */
  timeZone: string
}

/** `run`: the first line it is given: a program and what it is given, run in a folder there with the person's environment. */
export interface FarRunJob {
  words: string[]
  cwd: string
  env: Record<string, string>
  /** What it prints on its error output is told too. */
  errorsToo?: boolean
}
/** Each line after it: what the program is to read, or that its input ends. */
export type FarRunInput = { write: string } | { end: true }
/** Each answer: what the program printed, that it ended, or why it did not start. */
export type FarRunOutput = { out: string } | { ended: number | null } | { failed: string }

/** A line longer than this is not a chat's: the largest holds one image (see chatImages.ts). */
const MAX_LINE = 128 * 1024 * 1024

/** Calls `line` for each line of what comes. A line comes in many pieces, joined once it is whole. */
export function eachLine(line: (text: string) => void): (chunk: Buffer) => void {
  const decoder = new StringDecoder('utf8')
  let pieces: string[] = []
  let length = 0
  return (chunk) => {
    let text = decoder.write(chunk)
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      pieces.push(text.slice(0, end))
      const whole = pieces.join('')
      pieces = []
      length = 0
      text = text.slice(end + 1)
      line(whole)
    }
    if (!text) return
    length += text.length
    if (length > MAX_LINE) throw new Error('a line without an end')
    pieces.push(text)
  }
}
