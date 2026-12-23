// What a line of the app's log may hold. A log is looked at and attached to reports, so nothing
// secret goes in, whatever an error message carries: values named as secrets, credentials, keys,
// the secret part of an address, and any long unbroken run of letters and digits (a token, a
// key, a hash) are masked; and a line is cut short, so the text of a file or a conversation an
// error message happens to hold does not fill the log. The home folder is written as `~`.
// Two things a report is traced by stay in part: the start of a commit's hash or a session's ID, where
// the words right before it say that is what it is, and the number of a run, a pull request or an issue on GitHub, without its repository's name.

/** Longest line kept; the rest is cut, and said so. */
export const LOG_LINE_MAX = 2000

const MASK = '[hidden]'

/** What says, right before a value, that it is a commit or a conversation's ID. Not "session_id=": a cookie is written so. Nor a longer name such as "Mcp-Session-Id": a server may take that as a secret. */
const ID_NAMED = String.raw`(?<![A-Za-z]|[A-Za-z0-9][-_])(?:(?:commit|revision|HEAD|object|tree)(?:\s{0,3}[:=]\s{0,3}|\s{1,3})|(?:session|thread|conversation|turn)[ _-]?id\\?["']?(?:\s{0,3}:\s{0,3}|\s{1,3})|(?:session|thread|conversation|turn|resume)\s{1,3})\\?["'(]?`
/** A hash (40 or 64 hex digits) or a UUID so named: its first eight say which one, and what is left out is too long to guess. */
const ID = new RegExp(String.raw`(?<=${ID_NAMED})([0-9a-f]{8})(?:[0-9a-f]{32}|[0-9a-f]{56}|-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![A-Za-z0-9+/_=@-])`, 'gi')
/** A run, a pull request or an issue on GitHub, up to its number. */
const GITHUB_NUMBER = /https:\/\/github\.com\/(?:<repo>|[\w.-]+\/[\w.-]+)\/((?:actions\/runs|pull|issues)\/\d{1,15}(?:\/job\/\d{1,15})?)(?![\w%+=-])/g

/** Masks what may be secret in a line of the log, and cuts it to LOG_LINE_MAX. */
export function logLine(text: string): string {
  let s = text
    // Bearer / Basic credentials (first: a header's value is one of them).
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, (_m, kind: string) => `${kind} ${MASK}`)
    // key=value / key: value, named as a secret.
    .replace(/\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|apikey|auth|authorization|credential|cookie|session[_-]?key)[\w-]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi, (_m, key: string, sep: string) => `${key}${sep}${MASK}`)
    // Vendor keys.
    .replace(/\b(sk|pk|xai|ghp|gho|ghs|github_pat|AIza)[-_][A-Za-z0-9_-]{8,}/g, MASK)
    .replace(GITHUB_NUMBER, 'https://github.com/<repo>/$1')
    // The secret part of an address (a long path segment or query value).
    .replace(/(https?:\/\/[^\s/]+)(\/[^\s]*)/g, (_m, origin: string, rest: string) => origin + rest.replace(/[A-Za-z0-9_-]{16,}/g, MASK))
    .replace(ID, `$1${MASK}`)
    // Any other long unbroken run of letters and digits: a token or a key. A number kept above is passed over.
    .replace(/(https:\/\/github\.com\/<repo>\/(?:actions\/runs|pull|issues)\/\d{1,15}(?:\/job\/\d{1,15})?)(?![\w%+=-])|[A-Za-z0-9+/_=-]{32,}/g, (_m, kept?: string) => kept ?? MASK)
  if (s.length > LOG_LINE_MAX) s = `${s.slice(0, LOG_LINE_MAX)}… (${s.length - LOG_LINE_MAX} more characters not kept)`
  // One line in the log per entry.
  return s.replace(/\r?\n/g, '\n    ')
}

/**
 * `text` with the home folder written as `~`: its path holds the user's name on the computer.
 * Found in either slash style, in any letter case, and as WSL names it.
 */
export function hideHome(text: string, home: string): string {
  const parts = home.replace(/[\\/]+$/, '').split(/[\\/]+/)
  // A home of one part ("/", "C:") would match nearly every path.
  if (parts.length < 2 || !parts[1]) return text
  const body = (list: string[]): string => list.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+')
  const drive = /^([A-Za-z]):$/.exec(parts[0]!)
  const forms = drive ? [body(parts), `/mnt/${drive[1]!.toLowerCase()}/${body(parts.slice(1))}`] : [body(parts)]
  // Not inside a longer name: another user's folder may begin with this one's.
  return text.replace(new RegExp(`(?:${forms.join('|')})(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'giu'), '~')
}
