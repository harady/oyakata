// What the app and its helper on another machine (src/host/far.ts) say to each other.

/** What the line with the helper's answer starts with. */
export const FAR_ANSWER = 'oyakata answers: '

/** `env`: the environment programs get there, and the person's shell's (null when it did not start or end). */
export interface FarEnvironments {
  plain: Record<string, string>
  shell: Record<string, string> | null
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
