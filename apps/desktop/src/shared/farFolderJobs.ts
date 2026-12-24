// What the app and the folder worker on another machine (src/main/folderWorker.ts) say to each other,
// one line each over the connection that started it: the app asks about a session's folder there, and
// the worker reads it with the code that reads one here.

/** `folder`: the first line the helper is given (see src/host/far.ts). */
export interface FarFolderJob {
  /** The environment of the person's programs there, for the git it runs. */
  env: Record<string, string>
}

/** The folders there that may be asked about, as paths there. Told before the first request, and when they change. */
export interface FarAllowed {
  /** Those of the app's sessions on that machine. */
  folders: string[]
  /** Those the person trusted in the app. */
  trusted: string[]
  /** The repositories found in one of them that is in none itself, by that folder. */
  inside: Record<string, string[]>
}

export type FarFolderRequest =
  | { allow: FarAllowed }
  /** One of the calls in src/main/farCalls, answered under its number. */
  | { n: number; call: string; args: unknown[] }
  /** The app has read one more part: another may follow. */
  | { taken: true }
  /** Said by the helper there when the app is gone: the worker ends once it has finished what it was asked, such as saving a file. */
  | { ended: true }

export type FarFolderMessage =
  /** Said every few seconds while something is being read, so that a slow answer is told from a lost connection. */
  | { alive: true }
  /** Something changed in a folder that is watched: its path there, as it was given. */
  | { changed: string }
  /** A piece of the answer to a request: the JSON of a FarResult, cut up so that a long one does not hold up the others. */
  | { n: number; part: string; last?: true }

/** How much of a file is read at once for its download: a number of threes, so that its base64 has no end of its own but at the file's. */
export const FILE_PIECE_BYTES = 192 * 1024
/** The longest answer that holds one: its base64, and what is said beside it. */
export const FILE_PIECE_ANSWER_MAX = (FILE_PIECE_BYTES / 3) * 4 + 1000
/** Part of a file, as `files:piece` gives it: `word` tells that file from another put in its place, `data` is base64. */
export interface FilePiece { word: string; size: number; data: string }
/** `changed`: another file is there now, or less of it. */
export type FilePieceProblem = 'outside' | 'unreadable' | 'changed'

export type FarResult = { ok: true; value: unknown } | { ok: false; message: string }
