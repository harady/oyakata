// What a phone reads of a session's folder: its folders and files, to read only. The computer decides
// what is shown (a link, a secret or a very large file is not), the phone only asks by a path inside
// the session's folder and never by an absolute one.

import { insidePath } from './branchChanges.ts'

/** The most of a text file sent, in bytes: the rest is left, and the page says so. */
export const MOBILE_FILE_TEXT_BYTES = 200 * 1024
/** The largest picture sent, in bytes (it goes in one answer, as text). */
export const MOBILE_FILE_IMAGE_BYTES = 1536 * 1024
/** Most rows of one folder; a bigger one says there are more. */
export const MOBILE_FOLDER_MOST = 1000

export interface MobileFolder {
  entries: { name: string; folder: boolean }[]
  /** The folder has more than are listed. */
  more?: true
}

/** `apart`: it is on another machine, which is not connected. `unread`: that machine did not give it. */
export type MobileFileNone = 'hidden' | 'binary' | 'large' | 'missing' | 'apart' | 'unread'

export type MobileFile =
  /** `cut`: only the start of it is here; `size` is its whole size in bytes. */
  | { kind: 'text'; text: string; size: number; cut?: true }
  /** `data` is base64. */
  | { kind: 'image'; mime: string; data: string }
  | { kind: 'none'; why: MobileFileNone }

/** Names that are kept from a phone altogether: secrets and keys. Their folders too (see `phonePathHidden`). */
const HIDDEN_FOLDERS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube'])
const HIDDEN_NAMES = new Set(['.npmrc', '.netrc', '.pypirc', '.git-credentials', 'credentials', 'credentials.json', 'secrets.json', 'service-account.json', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'])
const HIDDEN_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks', '.ppk', '.kdbx'])
/** An environment file that is only an example to copy: it holds no value. */
const ENV_EXAMPLE = /^\.env(\.[\w-]+)*\.(example|sample|template|dist|defaults)$/i

/** Whether one name (a file's or a folder's) is kept from a phone. */
export function phoneNameHidden(name: string): boolean {
  const lower = name.toLowerCase()
  if (lower === '.git' || HIDDEN_FOLDERS.has(lower) || HIDDEN_NAMES.has(lower)) return true
  if (lower === '.env' || lower.startsWith('.env.')) return !ENV_EXAMPLE.test(lower)
  const dot = lower.lastIndexOf('.')
  return dot > 0 && HIDDEN_EXTENSIONS.has(lower.slice(dot))
}

/** Whether a path inside the folder goes through a name kept from a phone. */
export function phonePathHidden(path: string): boolean {
  return path.split(/[\\/]/).some((part) => !!part && phoneNameHidden(part))
}

const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

/** The type of a picture a phone is sent, by its name; null for any other file (SVG is text, and is shown as text). */
export function phoneImageType(name: string): string | null {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? (IMAGES[name.slice(dot).toLowerCase()] ?? null) : null
}

/** Where a phone asks for one folder of a session (`path` from the session's folder; none for its top), or for one file. */
export function mobileFilesPath(sessionId: string, kind: 'folder' | 'file', path = ''): string {
  const query = new URLSearchParams({ session: sessionId })
  if (path) query.set('path', path)
  return `/api/${kind === 'folder' ? 'read-folder' : 'read-file'}?${query}`
}

/**
 * The path such a request names: `''` for the top of the folder; null when it is not one a phone can ask for
 * (a full path, one going up, or one that goes through a name kept from a phone). Only a file needs one (`needed`).
 */
export function parseMobilePathAsk(query: URLSearchParams, needed: boolean): string | null {
  const path = (query.get('path') ?? '').replace(/\/+$/, '')
  if (!path) return needed ? null : ''
  return insidePath(path) && !phonePathHidden(path) ? path : null
}
